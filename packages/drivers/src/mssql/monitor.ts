import type { ServerStatus } from '@dbstudio/shared';
import { DriverError } from '../common/errors.js';
import { checkId, checkVariableName, clip, num, text } from '../common/monitor.js';
import { quoteLiteral } from '../common/sql.js';
import type { DriverSession, ServerMonitor } from '../types.js';
import type { MssqlSession } from './session.js';

type Row = Record<string, unknown>;

/** SQL Server: sys.dm_exec_sessions/requests, sys.configurations (sp_configure), perf counters. */
export function mssqlMonitor(as: (s: DriverSession) => MssqlSession): ServerMonitor {
  return {
    async listProcesses(s) {
      const rows = await as(s).rows<Row>(
        `SELECT s.session_id, s.login_name, s.host_name, DB_NAME(s.database_id) AS db,
                COALESCE(r.status, s.status) AS state, s.program_name,
                DATEDIFF(SECOND, COALESCE(r.start_time, s.last_request_start_time), SYSDATETIME()) AS secs,
                t.text AS sql_text, CASE WHEN s.session_id = @@SPID THEN 1 ELSE 0 END AS self
           FROM sys.dm_exec_sessions s
           LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id
           OUTER APPLY sys.dm_exec_sql_text(r.sql_handle) t
          WHERE s.is_user_process = 1
          ORDER BY s.session_id`,
      );
      return rows.map((r) => ({
        id: String(r.session_id),
        user: text(r.login_name),
        host: text(r.host_name),
        database: text(r.db),
        state: text(r.state),
        seconds: num(r.secs),
        sql: clip(r.sql_text),
        program: text(r.program_name),
        self: Number(r.self) === 1,
      }));
    },
    // SQL Server has no "cancel statement only" command: KILL ends the session (and rolls back).
    buildKill(id, { queryOnly }) {
      if (queryOnly)
        throw new DriverError({
          message: 'SQL Server can only end the whole session',
          code: 'NOT_SUPPORTED',
        });
      return [`KILL ${checkId(id, /^\d+$/)}`];
    },
    async listVariables(s) {
      const rows = await as(s).rows<Row>(
        `SELECT name, CAST(value_in_use AS nvarchar(100)) AS value, description, is_dynamic, is_advanced
           FROM sys.configurations ORDER BY name`,
      );
      return rows.map((r) => ({
        name: String(r.name),
        value: text(r.value) ?? '',
        description: text(r.description),
        category: r.is_advanced ? 'advanced' : undefined,
        editable: true,
        restart: !r.is_dynamic,
      }));
    },
    buildSetVariable(name, value) {
      // Names contain spaces and parentheses ("max server memory (MB)"): pass them as a literal.
      if (!/^[\w ()-]+$/.test(name)) checkVariableName(name);
      const v = checkId(value.trim(), /^-?\d+$/, 'value (a whole number)');
      return [`EXEC sp_configure ${quoteLiteral(name)}, ${v}`, 'RECONFIGURE'];
    },
    async getStatus(s) {
      const rows = await as(s).rows<Row>(
        `SELECT RTRIM(counter_name) AS name, cntr_value AS value
           FROM sys.dm_os_performance_counters
          WHERE (object_name LIKE '%:General Statistics%' AND counter_name IN
                   ('User Connections', 'Logins/sec', 'Logouts/sec', 'Processes blocked'))
             OR (object_name LIKE '%:SQL Statistics%' AND counter_name IN
                   ('Batch Requests/sec', 'SQL Compilations/sec', 'SQL Re-Compilations/sec'))
             OR (object_name LIKE '%:Databases%' AND instance_name = '_Total' AND counter_name IN
                   ('Transactions/sec', 'Log Flushes/sec'))
          UNION ALL
         SELECT 'Active requests', COUNT(*) FROM sys.dm_exec_requests r
           JOIN sys.dm_exec_sessions s ON s.session_id = r.session_id WHERE s.is_user_process = 1
          UNION ALL
         SELECT 'Uptime (s)', DATEDIFF(SECOND, sqlserver_start_time, SYSDATETIME()) FROM sys.dm_os_sys_info`,
      );
      const get = (n: string) => num(rows.find((r) => r.name === n)?.value);
      const out: ServerStatus = {
        at: new Date().toISOString(),
        // "/sec" counters are cumulative in this view; the client turns them into rates.
        connections: get('User Connections'),
        active: get('Active requests'),
        queries: get('Batch Requests/sec'),
        transactions: get('Transactions/sec'),
        uptimeSeconds: get('Uptime (s)'),
        counters: rows.map((r) => ({ name: String(r.name), value: text(r.value) ?? '' })),
      };
      return out;
    },
  };
}
