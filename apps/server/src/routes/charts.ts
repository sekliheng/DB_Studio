import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  CHART_MAX_ROWS,
  chartDataSchema,
  ERROR_CODES,
  saveChartSchema,
  saveDashboardSchema,
  type Chart,
  type ChartConfig,
  type ChartData,
  type ChartType,
  type Dashboard,
  type DashboardFilter,
  type DashboardItem,
  type SaveChart,
} from '@dbstudio/shared';
import {
  bindParameters,
  classifyStatement,
  findParameters,
  splitStatements,
  type Dialect,
  type ParamValue,
} from '@dbstudio/sql-tools';
import { charts, dashboards, type ChartRow, type DashboardRow } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../plugins/auth.js';

const idParams = z.object({ id: z.uuid() });
const TIMEOUT_MS = 60_000;

const toChart = (r: ChartRow): Chart => ({
  id: r.id,
  name: r.name,
  connectionId: r.connectionId,
  database: r.database ?? undefined,
  schema: r.schema ?? undefined,
  sql: r.sql,
  type: r.type as ChartType,
  config: r.config as ChartConfig,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});
const toDashboard = (r: DashboardRow): Dashboard => ({
  id: r.id,
  name: r.name,
  items: r.items as DashboardItem[],
  filters: r.filters as DashboardFilter[],
  refreshSeconds: r.refreshSeconds,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

/** A chart may only read: one statement that returns rows. Placeholders become literals. */
function chartSql(sql: string, dialect: Dialect, params: Record<string, string | null>): string {
  const statements = splitStatements(sql, dialect);
  const one = statements[0]?.sql;
  if (statements.length !== 1 || !one || classifyStatement(one, dialect).kind !== 'select')
    throw new HttpError(400, ERROR_CODES.VALIDATION, 'A chart needs exactly one SELECT statement');
  const values: Record<string, ParamValue> = {};
  for (const p of findParameters(one, dialect)) {
    const value = params[p.name];
    values[p.name] = value == null ? { kind: 'null' } : { kind: 'text', value };
  }
  return bindParameters(one, values, dialect);
}

/** Charts, dashboards and the data behind them. */
export const chartRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('preHandler', requireAuth);

  app.post(
    '/charts/data',
    { schema: { body: chartDataSchema } },
    async (req): Promise<ChartData> => {
      const user = req.user!;
      const { connectionId, database, schema, sql, params } = req.body;
      const conn = await app.connections.get(user.id, connectionId);
      const text = chartSql(sql, conn.engine as Dialect, params);
      // Own session: changing its schema must not affect browsing or the query tabs.
      return app.pool.run(
        user.id,
        connectionId,
        { sessionKey: `chart:${schema ?? ''}`, database },
        async (s, d) => {
          if (schema && d.capabilities.schemas) await s.setContext({ database, schema });
          const r = await s.query(text, [], { maxRows: CHART_MAX_ROWS, timeoutMs: TIMEOUT_MS });
          return { columns: r.columns, rows: r.rows, truncated: r.truncated };
        },
      );
    },
  );

  /* ---------- charts ---------- */

  const chartValues = async (userId: string, b: SaveChart) => {
    await app.connections.get(userId, b.connectionId); // must be the user's
    return { ...b, database: b.database ?? null, schema: b.schema ?? null };
  };
  const ownChart = (userId: string, id: string) =>
    and(eq(charts.id, id), eq(charts.ownerId, userId));
  const found = <T>(row: T | undefined, what: string): T => {
    if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, `${what} not found`);
    return row;
  };

  app.get('/charts', async (req) => {
    const rows = await app.db
      .select()
      .from(charts)
      .where(eq(charts.ownerId, req.user!.id))
      .orderBy(charts.name);
    return { charts: rows.map(toChart) };
  });

  app.post('/charts', { schema: { body: saveChartSchema } }, async (req, reply) => {
    const userId = req.user!.id;
    const [row] = await app.db
      .insert(charts)
      .values({ ownerId: userId, ...(await chartValues(userId, req.body)) })
      .returning();
    return reply.status(201).send({ chart: toChart(row!) });
  });

  app.put('/charts/:id', { schema: { params: idParams, body: saveChartSchema } }, async (req) => {
    const userId = req.user!.id;
    const [row] = await app.db
      .update(charts)
      .set({ ...(await chartValues(userId, req.body)), updatedAt: new Date() })
      .where(ownChart(userId, req.params.id))
      .returning();
    return { chart: toChart(found(row, 'Chart')) };
  });

  app.delete('/charts/:id', { schema: { params: idParams } }, async (req, reply) => {
    const [row] = await app.db
      .delete(charts)
      .where(ownChart(req.user!.id, req.params.id))
      .returning();
    found(row, 'Chart');
    return reply.status(204).send();
  });

  /* ---------- dashboards ---------- */

  const ownDashboard = (userId: string, id: string) =>
    and(eq(dashboards.id, id), eq(dashboards.ownerId, userId));

  app.get('/dashboards', async (req) => {
    const rows = await app.db
      .select()
      .from(dashboards)
      .where(eq(dashboards.ownerId, req.user!.id))
      .orderBy(dashboards.name);
    return { dashboards: rows.map(toDashboard) };
  });

  app.post('/dashboards', { schema: { body: saveDashboardSchema } }, async (req, reply) => {
    const [row] = await app.db
      .insert(dashboards)
      .values({ ownerId: req.user!.id, ...req.body })
      .returning();
    return reply.status(201).send({ dashboard: toDashboard(row!) });
  });

  app.put(
    '/dashboards/:id',
    { schema: { params: idParams, body: saveDashboardSchema } },
    async (req) => {
      const [row] = await app.db
        .update(dashboards)
        .set({ ...req.body, updatedAt: new Date() })
        .where(ownDashboard(req.user!.id, req.params.id))
        .returning();
      return { dashboard: toDashboard(found(row, 'Dashboard')) };
    },
  );

  app.delete('/dashboards/:id', { schema: { params: idParams } }, async (req, reply) => {
    const [row] = await app.db
      .delete(dashboards)
      .where(ownDashboard(req.user!.id, req.params.id))
      .returning();
    found(row, 'Dashboard');
    return reply.status(204).send();
  });
};
