import type { ServerStatus } from '@dbstudio/shared';
import { checkId, checkVariableName, clip, num, text } from '../common/monitor.js';
import { quoteLiteral } from '../common/sql.js';
import type { DriverSession, ServerMonitor } from '../types.js';
import type { OracleSession } from './session.js';

type Row = Record<string, unknown>;

/**
 * Oracle: V$SESSION, V$PARAMETER and V$SYSSTAT. These views need SELECT_CATALOG_ROLE (or
 * SELECT ANY DICTIONARY); without it the engine's error is shown.
 */
export function oracleMonitor(as: (s: DriverSession) => OracleSession): ServerMonitor {
  return {
    async listProcesses(s) {
      const rows = await as(s).rows<Row>(
        `SELECT s.SID || ',' || s.SERIAL# AS ID, s.USERNAME, s.MACHINE, s.SCHEMANAME, s.STATUS,
                s.PROGRAM, s.LAST_CALL_ET, q.SQL_TEXT,
                CASE WHEN s.SID = SYS_CONTEXT('USERENV', 'SID') THEN 1 ELSE 0 END AS SELF
           FROM V$SESSION s LEFT JOIN V$SQL q
             ON q.SQL_ID = s.SQL_ID AND q.CHILD_NUMBER = s.SQL_CHILD_NUMBER
          WHERE s.TYPE = 'USER'
          ORDER BY s.SID`,
      );
      return rows.map((r) => ({
        id: String(r.ID),
        user: text(r.USERNAME),
        host: text(r.MACHINE),
        database: text(r.SCHEMANAME),
        state: text(r.STATUS),
        seconds: num(r.LAST_CALL_ET),
        sql: clip(r.SQL_TEXT),
        program: text(r.PROGRAM),
        self: Number(r.SELF) === 1,
      }));
    },
    buildKill(id, { queryOnly }) {
      const sid = quoteLiteral(checkId(id, /^\d+,\d+$/));
      return [
        queryOnly ? `ALTER SYSTEM CANCEL SQL ${sid}` : `ALTER SYSTEM KILL SESSION ${sid} IMMEDIATE`,
      ];
    },
    async listVariables(s) {
      const rows = await as(s).rows<Row>(
        `SELECT NAME, VALUE, DESCRIPTION, ISSYS_MODIFIABLE FROM V$PARAMETER ORDER BY NAME`,
      );
      return rows.map((r) => ({
        name: String(r.NAME),
        value: text(r.VALUE) ?? '',
        description: text(r.DESCRIPTION),
        editable: r.ISSYS_MODIFIABLE !== 'FALSE',
        restart: r.ISSYS_MODIFIABLE === 'FALSE',
      }));
    },
    buildSetVariable(name, value) {
      const v = value.trim();
      const literal = /^-?\d+$/.test(v) || /^(TRUE|FALSE)$/i.test(v) ? v : quoteLiteral(v);
      return [`ALTER SYSTEM SET ${checkVariableName(name)} = ${literal} SCOPE = BOTH`];
    },
    async getStatus(s) {
      const rows = await as(s).rows<Row>(
        `SELECT NAME, VALUE FROM V$SYSSTAT WHERE NAME IN
           ('logons current', 'execute count', 'user commits', 'user rollbacks', 'user calls',
            'bytes received via SQL*Net from client', 'bytes sent via SQL*Net to client',
            'parse count (total)', 'physical reads', 'session logical reads')
         UNION ALL
         SELECT 'active sessions', COUNT(*) FROM V$SESSION WHERE TYPE = 'USER' AND STATUS = 'ACTIVE'
         UNION ALL
         SELECT 'uptime', ROUND((SYSDATE - STARTUP_TIME) * 86400) FROM V$INSTANCE`,
      );
      const get = (n: string) => num(rows.find((r) => r.NAME === n)?.VALUE);
      const commits = get('user commits');
      const rollbacks = get('user rollbacks');
      const out: ServerStatus = {
        at: new Date().toISOString(),
        connections: get('logons current'),
        active: get('active sessions'),
        queries: get('execute count'),
        transactions: commits != null ? commits + (rollbacks ?? 0) : undefined,
        bytesIn: get('bytes received via SQL*Net from client'),
        bytesOut: get('bytes sent via SQL*Net to client'),
        uptimeSeconds: get('uptime'),
        counters: rows.map((r) => ({ name: String(r.NAME), value: text(r.VALUE) ?? '' })),
      };
      return out;
    },
  };
}
