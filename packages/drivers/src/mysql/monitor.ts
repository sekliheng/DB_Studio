import type { ServerStatus, ServerVariable } from '@dbstudio/shared';
import { checkId, checkVariableName, clip, num, text } from '../common/monitor.js';
import { quoteLiteral } from '../common/sql.js';
import type { DriverSession, ServerMonitor } from '../types.js';
import type { MysqlSession } from './session.js';

type Row = Record<string, unknown>;

/** Variables that `SET GLOBAL` refuses (read-only or startup-only). Best effort: MySQL has no flag. */
const READ_ONLY =
  /^(basedir|datadir|version.*|port|socket|server_uuid|character_sets_dir|plugin_dir|tmpdir|pid_file|log_error|lower_case_table_names|innodb_page_size|innodb_log_group_home_dir|hostname|have_.*|license|protocol_version|skip_.*|bind_address|core_file|large_files_support)$/i;

const STATUS: Record<string, keyof ServerStatus> = {
  threads_connected: 'connections',
  threads_running: 'active',
  questions: 'queries',
  com_commit: 'transactions',
  bytes_received: 'bytesIn',
  bytes_sent: 'bytesOut',
  uptime: 'uptimeSeconds',
};

/** MySQL/MariaDB: information_schema.PROCESSLIST, SHOW GLOBAL VARIABLES/STATUS, KILL. */
export function mysqlMonitor(as: (s: DriverSession) => MysqlSession): ServerMonitor {
  return {
    async listProcesses(s) {
      const m = as(s);
      const rows = await m.rows<Row>(
        `SELECT ID, USER, HOST, DB, COMMAND, TIME, STATE, INFO
           FROM information_schema.PROCESSLIST ORDER BY ID`,
      );
      return rows.map((r) => ({
        id: String(r.ID),
        user: text(r.USER),
        host: text(r.HOST),
        database: text(r.DB),
        state: [text(r.COMMAND), text(r.STATE)].filter(Boolean).join(': ') || undefined,
        seconds: num(r.TIME),
        sql: clip(r.INFO),
        self: Number(r.ID) === m.threadId,
      }));
    },
    buildKill(id, { queryOnly }) {
      return [`KILL ${queryOnly ? 'QUERY ' : ''}${checkId(id, /^\d+$/)}`];
    },
    async listVariables(s) {
      const rows = await as(s).rows<Row>('SHOW GLOBAL VARIABLES');
      return rows.map((r): ServerVariable => ({
        name: String(r.Variable_name),
        value: text(r.Value) ?? '',
        editable: !READ_ONLY.test(String(r.Variable_name)),
      }));
    },
    buildSetVariable(name, value) {
      const v = value.trim();
      const literal =
        /^-?\d+(\.\d+)?$/.test(v) || /^(ON|OFF|DEFAULT)$/i.test(v) ? v : quoteLiteral(v);
      return [`SET GLOBAL ${checkVariableName(name)} = ${literal}`];
    },
    async getStatus(s) {
      const rows = await as(s).rows<Row>('SHOW GLOBAL STATUS');
      const out: ServerStatus = { at: new Date().toISOString(), counters: [] };
      let rollbacks = 0;
      for (const r of rows) {
        const name = String(r.Variable_name);
        const value = text(r.Value) ?? '';
        out.counters.push({ name, value });
        const key = STATUS[name.toLowerCase()];
        if (key) (out as unknown as Record<string, number | undefined>)[key] = num(value);
        if (name.toLowerCase() === 'com_rollback') rollbacks = num(value) ?? 0;
      }
      if (out.transactions != null) out.transactions += rollbacks;
      return out;
    },
  };
}
