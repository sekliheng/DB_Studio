import type { ServerStatus } from '@dbstudio/shared';
import { checkId, checkVariableName, clip, num, text } from '../common/monitor.js';
import { quoteLiteral } from '../common/sql.js';
import type { DriverSession, ServerMonitor } from '../types.js';
import type { PgSession } from './session.js';

type Row = Record<string, unknown>;

/** PostgreSQL: pg_stat_activity, pg_settings, pg_stat_database; ALTER SYSTEM + reload. */
export function pgMonitor(as: (s: DriverSession) => PgSession): ServerMonitor {
  return {
    async listProcesses(s) {
      const rows = await as(s).rows<Row>(
        `SELECT pid, usename, client_addr::text AS host, datname, state, application_name,
                EXTRACT(EPOCH FROM (now() - COALESCE(query_start, backend_start)))::int AS secs,
                query, pid = pg_backend_pid() AS self
           FROM pg_stat_activity
          WHERE backend_type = 'client backend' OR backend_type IS NULL
          ORDER BY pid`,
      );
      return rows.map((r) => ({
        id: String(r.pid),
        user: text(r.usename),
        host: text(r.host),
        database: text(r.datname),
        state: text(r.state),
        seconds: num(r.secs),
        sql: clip(r.query),
        program: text(r.application_name) || undefined,
        self: Boolean(r.self),
      }));
    },
    buildKill(id, { queryOnly }) {
      const pid = checkId(id, /^\d+$/);
      return [`SELECT ${queryOnly ? 'pg_cancel_backend' : 'pg_terminate_backend'}(${pid})`];
    },
    async listVariables(s) {
      const rows = await as(s).rows<Row>(
        `SELECT name, setting, unit, category, short_desc, context FROM pg_settings ORDER BY name`,
      );
      return rows.map((r) => ({
        name: String(r.name),
        value: text(r.setting) ?? '',
        unit: text(r.unit),
        category: text(r.category),
        description: text(r.short_desc),
        // internal: compiled in; the rest can be set with ALTER SYSTEM.
        editable: r.context !== 'internal',
        restart: r.context === 'postmaster',
      }));
    },
    buildSetVariable(name, value) {
      return [
        `ALTER SYSTEM SET ${checkVariableName(name)} = ${quoteLiteral(value)}`,
        'SELECT pg_reload_conf()',
      ];
    },
    async getStatus(s) {
      const [r] = await as(s).rows<Row>(
        `SELECT (SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend') AS conns,
                (SELECT count(*) FROM pg_stat_activity
                  WHERE backend_type = 'client backend' AND state = 'active') AS active,
                sum(xact_commit + xact_rollback) AS xacts, sum(tup_returned) AS returned,
                sum(tup_fetched) AS fetched, sum(tup_inserted) AS inserted,
                sum(tup_updated) AS updated, sum(tup_deleted) AS deleted,
                sum(blks_read) AS blks_read, sum(blks_hit) AS blks_hit, sum(deadlocks) AS deadlocks,
                sum(temp_bytes) AS temp_bytes,
                EXTRACT(EPOCH FROM now() - pg_postmaster_start_time())::bigint AS uptime
           FROM pg_stat_database`,
      );
      const counters = Object.entries(r ?? {}).map(([name, v]) => ({ name, value: text(v) ?? '' }));
      const status: ServerStatus = {
        at: new Date().toISOString(),
        connections: num(r?.conns),
        active: num(r?.active),
        // PostgreSQL counts transactions, not statements: they stand in for the query rate.
        transactions: num(r?.xacts),
        queries: num(r?.xacts),
        uptimeSeconds: num(r?.uptime),
        counters,
      };
      return status;
    },
  };
}
