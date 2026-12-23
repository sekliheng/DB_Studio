import { toGeneric, type DatabaseDriver, type DriverSession } from '@dbstudio/drivers';
import {
  ERROR_CODES,
  type BackupObject,
  type BackupSpec,
  type CellValue,
  type ObjectDefinition,
  type TableStructure,
  type WriteValue,
} from '@dbstudio/shared';
import type { Dialect } from '@dbstudio/sql-tools';
import { backups } from '../db/schema.js';
import { HttpError } from '../errors.js';
import type { Executor, JobRun } from '../jobs/executor.js';
import { transferValue } from '../jobs/transfer.js';
import { BACKUP_MARK, OBJECT_MARK, type BackupHeader, type SectionMark } from './backup-format.js';
import {
  createDefinition,
  definitionAt,
  listSyncObjects,
  orderTables,
  readObject,
  sequenceOwner,
  syncTypes,
  tableAt,
  withoutOwner,
} from './objects.js';
import { ScriptFile } from './script-file.js';

/**
 * Backups are gzipped SQL scripts written with the connection's own driver: unqualified
 * statements (restore runs them in the chosen database/schema), tables without foreign keys,
 * then their rows, then the foreign keys, then views, routines, triggers and events. Each part
 * starts with a `-- @dbstudio:object` line so a restore can pick objects.
 */

type Loaded = Awaited<ReturnType<typeof readObject>>;

const NON_TABLE_ORDER = ['view', 'materializedView', 'function', 'procedure', 'trigger', 'event'];

/** Unqualified: restore decides where objects go. */
const HERE = {};

async function writeTableData(
  ctx: JobRun,
  out: ScriptFile,
  session: DriverSession,
  driver: DatabaseDriver,
  spec: BackupSpec,
  table: TableStructure,
  item: { rows: number },
): Promise<number> {
  const columns = table.columns.filter((c) => !c.generated);
  if (!columns.length) return 0;
  const names = columns.map((c) => c.name);
  const kinds = columns.map((c) => toGeneric(driver.engine, c).kind);
  const target = { name: table.name };
  const sql = driver.buildSelect({
    table: { database: spec.database, schema: spec.schema, name: table.name },
    columns: names,
    sort: table.primaryKey?.columns.map((column) => ({ column, dir: 'asc' as const })),
  });
  let rows = 0;
  let batch: WriteValue[][] = [];
  const flush = async () => {
    if (!batch.length) return;
    await out.statements(driver.buildInsertRows(target, names, batch, table.columns));
    rows += batch.length;
    item.rows = rows;
    ctx.progress.done += batch.length;
    ctx.changed();
    batch = [];
  };
  for await (const ev of session.stream(sql, [], { signal: ctx.signal, batchSize: 1000 })) {
    if (ev.kind !== 'rows') continue;
    for (const r of ev.rows) {
      batch.push((r as CellValue[]).map((v, i) => transferValue(v, kinds[i]!)));
      if (batch.length >= spec.batchRows) await flush();
    }
  }
  await flush();
  const identity = columns.filter((c) => c.autoIncrement || c.identity);
  if (rows && identity.length) await out.statements(driver.buildAfterLoad(target, identity));
  return rows;
}

async function writeBackup(
  ctx: JobRun,
  spec: BackupSpec,
  session: DriverSession,
  driver: DatabaseDriver,
  out: ScriptFile,
  header: BackupHeader,
): Promise<BackupObject[]> {
  const path = { database: spec.database, schema: spec.schema };
  const wanted = spec.objects && new Set(spec.objects.map((o) => `${o.type}\u0000${o.name}`));
  const listed = (await listSyncObjects(driver, session, path, syncTypes([driver]))).filter(
    (o) => !wanted || wanted.has(`${o.type}\u0000${o.name}`),
  );
  const loaded: Loaded[] = [];
  for (const o of listed) {
    if (ctx.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
    const l = await readObject(driver, session, o);
    if (l.body === undefined)
      ctx.log('warn', `${o.name}: its definition could not be read; not backed up`);
    else loaded.push(l);
  }
  const tables = orderTables(
    loaded
      .filter((l) => l.type === 'table')
      .map((l) => ({ ...l, body: tableAt(l.body as TableStructure, path, HERE) })),
  );
  const sequences = loaded.filter((l) => l.type === 'sequence');
  const others = loaded
    .filter((l) => l.type !== 'table' && l.type !== 'sequence')
    .sort((a, b) => NON_TABLE_ORDER.indexOf(a.type) - NON_TABLE_ORDER.indexOf(b.type));

  ctx.progress.items = tables.map((t) => ({ name: t.name, status: 'pending', rows: 0 }));
  ctx.changed();
  const objects: BackupObject[] = [];
  const describe = (l: Loaded): BackupObject => ({
    type: l.type,
    name: l.name,
    objectName: l.ref.name !== l.name ? l.ref.name : undefined,
    parent: l.ref.parent,
    signature: l.ref.signature,
  });
  const section = async (mark: SectionMark, statements: string[]) => {
    await out.blank();
    await out.comment(`${OBJECT_MARK}${JSON.stringify(mark)}`);
    await out.statements(statements);
  };

  await out.comment(
    `DBStudio backup of ${header.connection}${header.schema ? ` / ${header.schema}` : ''}`,
  );
  await out.comment(`${BACKUP_MARK}${JSON.stringify(header)}`);

  for (const s of sequences) {
    objects.push(describe(s));
    await section(
      { type: 'sequence', name: s.name, part: 'create' },
      createDefinition(driver, withoutOwner(definitionAt(s.body as ObjectDefinition, path, HERE))),
    );
  }
  const inlineFks = driver.engine === 'sqlite';
  for (const t of tables) {
    objects.push(describe(t));
    await section(
      { type: 'table', name: t.name, part: 'create' },
      driver.buildCreateTable(inlineFks ? t.body : { ...t.body, foreignKeys: [] }),
    );
  }
  // Sequences owned by a column, once the tables exist and before rows reset their counters.
  for (const s of sequences) {
    const owner = sequenceOwner(driver, definitionAt(s.body as ObjectDefinition, path, HERE));
    if (owner.length) await section({ type: 'sequence', name: s.name, part: 'constraints' }, owner);
  }
  if (spec.includeData) {
    for (const t of tables) {
      const item = ctx.progress.items.find((i) => i.name === t.name)!;
      item.status = 'running';
      ctx.changed();
      await out.blank();
      await out.comment(
        `${OBJECT_MARK}${JSON.stringify({ type: 'table', name: t.name, part: 'data' })}`,
      );
      const rows = await writeTableData(ctx, out, session, driver, spec, t.body, item);
      objects.find((o) => o.type === 'table' && o.name === t.name)!.rows = rows;
      item.status = 'done';
      ctx.changed();
    }
  }
  if (!inlineFks)
    for (const t of tables)
      if (t.body.foreignKeys.length)
        await section(
          { type: 'table', name: t.name, part: 'constraints' },
          driver.buildAlterTable({ before: { ...t.body, foreignKeys: [] }, after: t.body }),
        );
  for (const o of others) {
    objects.push(describe(o));
    await section(
      { type: o.type, name: o.name, part: 'create' },
      createDefinition(driver, definitionAt(o.body as ObjectDefinition, path, HERE)),
    );
  }
  for (const i of ctx.progress.items) if (i.status === 'pending') i.status = 'done';
  return objects;
}

export const backupExecutor: Executor<BackupSpec> = {
  title: (spec) => `Backup ${spec.name ?? spec.schema ?? spec.database ?? ''}`.trim(),
  writes: () => false,

  async preview(ctx, spec) {
    await ctx.connections.get(ctx.user.id, spec.connectionId);
    return { statements: [], warnings: [], confirm: [] };
  },

  async run(ctx, spec) {
    const conn = await ctx.connections.get(ctx.user.id, spec.connectionId);
    const out = new ScriptFile(ctx, conn.engine as Dialect, { gzip: true });
    const created = new Date();
    const name =
      spec.name?.trim() ||
      `${conn.name}${spec.schema ? `-${spec.schema}` : spec.database ? `-${spec.database}` : ''}-${created
        .toISOString()
        .slice(0, 19)
        .replace(/[:T]/g, '-')}`;
    try {
      const objects = await ctx.session(spec.connectionId, spec.database, (session, driver) =>
        writeBackup(ctx, spec, session, driver, out, {
          version: 1,
          engine: conn.engine,
          connection: conn.name,
          database: spec.database,
          schema: spec.schema,
          includeData: spec.includeData,
          createdAt: created.toISOString(),
        }),
      );
      if (ctx.signal.aborted) throw new HttpError(499, ERROR_CODES.CANCELLED, 'Cancelled');
      const file = await out.finish(`${name}.sql.gz`, { origin: 'backup', keep: true });
      const [row] = await ctx.db
        .insert(backups)
        .values({
          ownerId: ctx.user.id,
          connectionId: conn.id,
          connectionName: conn.name,
          engine: conn.engine,
          database: spec.database ?? null,
          schema: spec.schema ?? null,
          name,
          objects,
          includeData: spec.includeData,
          fileId: file.id,
        })
        .returning();
      ctx.log(
        'info',
        `Backed up ${objects.length} objects (${ctx.progress.done} rows) to ${file.name}`,
      );
      return { result: { backupId: row!.id } };
    } catch (err) {
      await out.discard();
      throw err;
    }
  },
};
