import { DriverError } from '../common/errors.js';
import type {
  CheckDef,
  ColumnDef,
  CompletionTable,
  FkAction,
  ForeignKeyDef,
  IndexDef,
  ObjectPath,
  ObjectRef,
  ObjectSummary,
  ObjectType,
  ServerInfo,
  TableStructure,
  TriggerDef,
} from '../types.js';
import { mssqlQuote, type MssqlSession } from './session.js';

/** `[db].sys` for catalog views of another database (or the current one). */
export const sys = (db?: string) => (db ? `${mssqlQuote(db)}.sys` : 'sys');
const isc = (db?: string) => (db ? `${mssqlQuote(db)}.INFORMATION_SCHEMA` : 'INFORMATION_SCHEMA');
const str = (v: unknown) => (v == null ? undefined : String(v));
const num = (v: unknown) => (v == null ? undefined : Number(v));

export async function mssqlServerInfo(s: MssqlSession): Promise<ServerInfo> {
  const [r] = await s.rows<Record<string, unknown>>(
    `SELECT CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(64)) AS v,
            CAST(SERVERPROPERTY('Edition') AS nvarchar(128)) AS edition,
            CAST(SERVERPROPERTY('Collation') AS nvarchar(128)) AS collation,
            SUSER_SNAME() AS usr, @@VERSION AS full_version`,
  );
  let uptime: number | undefined;
  try {
    const [u] = await s.rows<{ secs: number }>(
      'SELECT DATEDIFF(SECOND, sqlserver_start_time, SYSDATETIME()) AS secs FROM sys.dm_os_sys_info',
    );
    uptime = u?.secs;
  } catch {
    // needs VIEW SERVER STATE
  }
  const year = /Microsoft SQL Server (\d{4})/.exec(String(r?.full_version ?? ''))?.[1];
  return {
    engine: 'mssql',
    version: `SQL Server ${year ?? ''} ${str(r?.v) ?? ''}`.replace(/\s+/g, ' ').trim(),
    versionNumber: str(r?.v),
    uptimeSeconds: uptime,
    collation: str(r?.collation),
    currentUser: str(r?.usr),
    extra: r?.edition ? { edition: String(r.edition) } : undefined,
  };
}

export async function mssqlListDatabases(s: MssqlSession): Promise<string[]> {
  const rows = await s.rows<{ name: string }>(
    `SELECT name FROM sys.databases WHERE HAS_DBACCESS(name) = 1 AND state = 0 ORDER BY name`,
  );
  return rows.map((r) => r.name);
}

export async function mssqlListSchemas(s: MssqlSession, database?: string): Promise<string[]> {
  const rows = await s.rows<{ name: string }>(
    `SELECT s.name FROM ${sys(database)}.schemas s
      WHERE s.name NOT IN ('sys', 'INFORMATION_SCHEMA', 'guest')
        AND s.name NOT LIKE 'db[_]%'
      ORDER BY s.name`,
  );
  return rows.map((r) => r.name);
}

const TYPE_CODES: Partial<Record<ObjectType, string[]>> = {
  table: ['U'],
  view: ['V'],
  function: ['FN', 'IF', 'TF', 'FS', 'FT'],
  procedure: ['P', 'PC'],
  trigger: ['TR'],
  sequence: ['SO'],
  synonym: ['SN'],
};

const date = (v: unknown) => (v instanceof Date ? v.toISOString() : str(v));

export async function mssqlListObjects(
  s: MssqlSession,
  path: ObjectPath,
  type: ObjectType,
): Promise<ObjectSummary[]> {
  const db = path.database;
  const base = { ...(db ? { database: db } : {}), schema: path.schema };
  const c = sys(db);
  if (type === 'user') {
    // Logins; certificate logins (##…##) are internal.
    const rows = await s.rows<Record<string, unknown>>(
      `SELECT name, create_date AS created FROM sys.server_principals
        WHERE type IN ('S', 'U', 'G') AND name NOT LIKE '##%' ORDER BY name`,
    );
    return rows.map((r) => ({ type, name: String(r.name), createdAt: date(r.created) }));
  }
  if (type === 'index') {
    const rows = await s.rows<{ name: string; tbl: string }>(
      `SELECT i.name, t.name AS tbl FROM ${c}.indexes i
         JOIN ${c}.tables t ON t.object_id = i.object_id
         JOIN ${c}.schemas sc ON sc.schema_id = t.schema_id
        WHERE sc.name = @p1 AND i.name IS NOT NULL AND i.is_primary_key = 0
          AND i.is_unique_constraint = 0 AND t.is_ms_shipped = 0
        ORDER BY t.name, i.name`,
      [path.schema],
    );
    return rows.map((r) => ({ ...base, type, name: r.name, parent: r.tbl }));
  }
  const codes = TYPE_CODES[type];
  if (!codes) return [];
  if (type === 'table') {
    const rows = await s.rows<Record<string, unknown>>(
      `SELECT o.name, o.create_date AS created, o.modify_date AS updated,
              (SELECT SUM(p.rows) FROM ${c}.partitions p WHERE p.object_id = o.object_id AND p.index_id IN (0, 1)) AS row_count,
              (SELECT SUM(a.total_pages) * 8192 FROM ${c}.partitions p
                 JOIN ${c}.allocation_units a ON a.container_id = p.partition_id
                WHERE p.object_id = o.object_id) AS size,
              CAST(ep.value AS nvarchar(4000)) AS comment
         FROM ${c}.objects o
         JOIN ${c}.schemas sc ON sc.schema_id = o.schema_id
         LEFT JOIN ${c}.extended_properties ep
           ON ep.major_id = o.object_id AND ep.minor_id = 0 AND ep.class = 1 AND ep.name = 'MS_Description'
        WHERE sc.name = @p1 AND o.type = 'U' AND o.is_ms_shipped = 0
        ORDER BY o.name`,
      [path.schema],
    );
    return rows.map((r) => ({
      ...base,
      type,
      name: String(r.name),
      rowCount: num(r.row_count),
      sizeBytes: num(r.size),
      comment: str(r.comment) || undefined,
      createdAt: date(r.created),
      updatedAt: date(r.updated),
    }));
  }
  const rows = await s.rows<{ name: string; parent: string | null; created: Date; updated: Date }>(
    `SELECT o.name, OBJECT_NAME(o.parent_object_id, DB_ID(${db ? '@p2' : 'DB_NAME()'})) AS parent,
            o.create_date AS created, o.modify_date AS updated
       FROM ${c}.objects o JOIN ${c}.schemas sc ON sc.schema_id = o.schema_id
      WHERE sc.name = @p1 AND o.type IN (${codes.map((x) => `'${x}'`).join(', ')}) AND o.is_ms_shipped = 0
      ORDER BY o.name`,
    db ? [path.schema, db] : [path.schema],
  );
  return rows.map((r) => ({
    ...base,
    type,
    name: r.name,
    ...(type === 'trigger' && r.parent ? { parent: r.parent } : {}),
    createdAt: date(r.created),
    updatedAt: date(r.updated),
  }));
}

/** Type names that take a length, and the ones whose length counts characters not bytes. */
const SIZED = new Set(['char', 'varchar', 'nchar', 'nvarchar', 'binary', 'varbinary']);
const SCALED = new Set(['decimal', 'numeric']);
const FRACTIONAL = new Set(['datetime2', 'time', 'datetimeoffset']);

function columnType(
  r: Record<string, unknown>,
): Pick<ColumnDef, 'dataType' | 'length' | 'precision' | 'scale'> {
  const t = String(r.type_name);
  const maxLen = Number(r.max_length);
  if (SIZED.has(t)) {
    if (maxLen === -1) return { dataType: t, length: -1 };
    return { dataType: t, length: t.startsWith('n') ? maxLen / 2 : maxLen };
  }
  if (SCALED.has(t)) return { dataType: t, precision: Number(r.precision), scale: Number(r.scale) };
  if (FRACTIONAL.has(t)) return { dataType: t, precision: Number(r.scale) };
  return { dataType: t };
}

/** "((0))" → "0", "(getdate())" → "getdate()": SQL Server stores defaults wrapped in parentheses. */
export function unwrapDefault(v: string): string {
  let d = v.trim();
  while (d.startsWith('(') && d.endsWith(')') && balanced(d.slice(1, -1)))
    d = d.slice(1, -1).trim();
  return d;
}

function balanced(s: string): boolean {
  let depth = 0;
  let quote = false;
  for (const ch of s) {
    if (ch === "'") quote = !quote;
    if (quote) continue;
    if (ch === '(') depth++;
    if (ch === ')' && --depth < 0) return false;
  }
  return depth === 0;
}

const FK_ACTIONS: Record<string, FkAction | undefined> = {
  NO_ACTION: undefined,
  CASCADE: 'CASCADE',
  SET_NULL: 'SET NULL',
  SET_DEFAULT: 'SET DEFAULT',
};

export async function mssqlTableStructure(
  s: MssqlSession,
  ref: ObjectPath & { name: string },
): Promise<TableStructure> {
  const c = sys(ref.database);
  const schema = ref.schema ?? 'dbo';
  const [tbl] = await s.rows<{ id: number; comment: string | null }>(
    `SELECT t.object_id AS id, CAST(ep.value AS nvarchar(4000)) AS comment
       FROM ${c}.tables t JOIN ${c}.schemas sc ON sc.schema_id = t.schema_id
       LEFT JOIN ${c}.extended_properties ep
         ON ep.major_id = t.object_id AND ep.minor_id = 0 AND ep.class = 1 AND ep.name = 'MS_Description'
      WHERE sc.name = @p1 AND t.name = @p2`,
    [schema, ref.name],
  );
  if (!tbl)
    throw new DriverError({
      message: `Table ${schema}.${ref.name} was not found.`,
      code: 'NOT_FOUND',
    });
  const id = tbl.id;

  const [cols, keys, fkRows, checks, trigs] = await s.sets(
    `SELECT c.column_id, c.name, ty.name AS type_name, c.max_length, c.precision, c.scale, c.is_nullable,
            c.collation_name, c.is_identity, CAST(ic.seed_value AS nvarchar(40)) AS seed,
            CAST(ic.increment_value AS nvarchar(40)) AS incr, dc.definition AS default_def,
            cc.definition AS computed_def, cc.is_persisted,
            CAST(ep.value AS nvarchar(4000)) AS comment
       FROM ${c}.columns c
       JOIN ${c}.types ty ON ty.user_type_id = c.user_type_id
       LEFT JOIN ${c}.identity_columns ic ON ic.object_id = c.object_id AND ic.column_id = c.column_id
       LEFT JOIN ${c}.default_constraints dc ON dc.object_id = c.default_object_id
       LEFT JOIN ${c}.computed_columns cc ON cc.object_id = c.object_id AND cc.column_id = c.column_id
       LEFT JOIN ${c}.extended_properties ep
         ON ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.class = 1 AND ep.name = 'MS_Description'
      WHERE c.object_id = @p1 ORDER BY c.column_id;

     SELECT i.index_id, i.name, i.is_primary_key, i.is_unique_constraint, i.is_unique, i.type_desc,
            i.filter_definition, col.name AS col, ixc.is_descending_key, ixc.key_ordinal
       FROM ${c}.indexes i
       JOIN ${c}.index_columns ixc ON ixc.object_id = i.object_id AND ixc.index_id = i.index_id
       JOIN ${c}.columns col ON col.object_id = ixc.object_id AND col.column_id = ixc.column_id
      WHERE i.object_id = @p1 AND i.name IS NOT NULL AND ixc.is_included_column = 0
      ORDER BY i.name, ixc.key_ordinal;

     SELECT fk.name, pc.name AS col, rs.name AS ref_schema, rt.name AS ref_table, rc.name AS ref_col,
            fk.update_referential_action_desc AS on_update, fk.delete_referential_action_desc AS on_delete,
            fkc.constraint_column_id
       FROM ${c}.foreign_keys fk
       JOIN ${c}.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
       JOIN ${c}.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
       JOIN ${c}.tables rt ON rt.object_id = fkc.referenced_object_id
       JOIN ${c}.schemas rs ON rs.schema_id = rt.schema_id
       JOIN ${c}.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
      WHERE fk.parent_object_id = @p1 ORDER BY fk.name, fkc.constraint_column_id;

     SELECT name, definition FROM ${c}.check_constraints WHERE parent_object_id = @p1 ORDER BY name;

     SELECT tr.name, tr.is_instead_of_trigger, OBJECT_DEFINITION(tr.object_id) AS definition,
            STUFF((SELECT ', ' + te.type_desc FROM ${c}.trigger_events te
                    WHERE te.object_id = tr.object_id FOR XML PATH('')), 1, 2, '') AS events
       FROM ${c}.triggers tr WHERE tr.parent_id = @p1 ORDER BY tr.name;`,
    [id],
  );

  const columns: ColumnDef[] = (cols ?? []).map((r) => {
    const col: ColumnDef = {
      name: String(r.name),
      ...columnType(r),
      nullable: Boolean(r.is_nullable),
      defaultValue: r.default_def != null ? unwrapDefault(String(r.default_def)) : undefined,
      collation: str(r.collation_name),
      comment: str(r.comment) || undefined,
    };
    if (r.is_identity) {
      col.autoIncrement = true;
    }
    if (r.computed_def != null)
      col.generated = {
        expression: unwrapDefault(String(r.computed_def)),
        stored: Boolean(r.is_persisted),
      };
    return col;
  });

  type Ix = {
    name: string;
    pk: boolean;
    uc: boolean;
    unique: boolean;
    type: string;
    where?: string;
    cols: { name: string; order?: 'desc' }[];
  };
  const ixMap = new Map<string, Ix>();
  for (const r of keys ?? []) {
    const name = String(r.name);
    let ix = ixMap.get(name);
    if (!ix) {
      ix = {
        name,
        pk: Boolean(r.is_primary_key),
        uc: Boolean(r.is_unique_constraint),
        unique: Boolean(r.is_unique),
        type: String(r.type_desc),
        where: r.filter_definition ? unwrapDefault(String(r.filter_definition)) : undefined,
        cols: [],
      };
      ixMap.set(name, ix);
    }
    ix.cols.push({
      name: String(r.col),
      ...(r.is_descending_key ? { order: 'desc' as const } : {}),
    });
  }
  const all = [...ixMap.values()];
  const pk = all.find((i) => i.pk);
  const method = (t: string) => (t === 'CLUSTERED' ? 'CLUSTERED' : undefined);
  const indexes: IndexDef[] = all
    .filter((i) => !i.pk && !i.uc)
    .map((i) => ({
      name: i.name,
      columns: i.cols,
      unique: i.unique,
      method: method(i.type),
      where: i.where,
    }));
  const uniques: IndexDef[] = all
    .filter((i) => i.uc)
    .map((i) => ({ name: i.name, columns: i.cols, unique: true }));

  const fks = new Map<string, ForeignKeyDef>();
  for (const r of fkRows ?? []) {
    const name = String(r.name);
    let fk = fks.get(name);
    if (!fk) {
      fk = {
        name,
        columns: [],
        refSchema: String(r.ref_schema),
        refTable: String(r.ref_table),
        refColumns: [],
        onUpdate: FK_ACTIONS[String(r.on_update)],
        onDelete: FK_ACTIONS[String(r.on_delete)],
      };
      fks.set(name, fk);
    }
    fk.columns.push(String(r.col));
    fk.refColumns.push(String(r.ref_col));
  }

  const checkDefs: CheckDef[] = (checks ?? []).map((r) => ({
    name: String(r.name),
    expression: unwrapDefault(String(r.definition)),
  }));
  const triggers: TriggerDef[] = (trigs ?? []).map((r) => ({
    name: String(r.name),
    timing: r.is_instead_of_trigger ? 'INSTEAD OF' : 'AFTER',
    events: String(r.events ?? '')
      .split(/,\s*/)
      .filter(Boolean) as TriggerDef['events'],
    body: String(r.definition ?? '').trim(),
  }));

  return {
    ...(ref.database ? { database: ref.database } : {}),
    schema,
    name: ref.name,
    columns,
    primaryKey: pk ? { name: pk.name, columns: pk.cols.map((x) => x.name) } : undefined,
    indexes,
    uniques,
    foreignKeys: [...fks.values()],
    checks: checkDefs,
    triggers,
    comment: tbl.comment ?? undefined,
    options: pk && pk.type === 'NONCLUSTERED' ? { primaryKeyClustered: 'false' } : {},
  };
}

export async function mssqlObjectId(s: MssqlSession, ref: ObjectRef): Promise<number> {
  const [r] = await s.rows<{ id: number | null }>(
    `SELECT o.object_id AS id FROM ${sys(ref.database)}.objects o
       JOIN ${sys(ref.database)}.schemas sc ON sc.schema_id = o.schema_id
      WHERE sc.name = @p1 AND o.name = @p2`,
    [ref.schema ?? 'dbo', ref.name],
  );
  if (!r?.id)
    throw new DriverError({
      message: `${ref.type} ${ref.schema ?? 'dbo'}.${ref.name} was not found.`,
      code: 'NOT_FOUND',
    });
  return r.id;
}

/** Stored text of a view, routine or trigger (as written, including CREATE …). */
export async function mssqlModuleText(s: MssqlSession, ref: ObjectRef): Promise<string> {
  const id = await mssqlObjectId(s, ref);
  const [r] = await s.rows<{ def: string | null }>(
    `SELECT definition AS def FROM ${sys(ref.database)}.sql_modules WHERE object_id = @p1`,
    [id],
  );
  if (r?.def == null)
    throw new DriverError({
      message: `The definition of ${ref.name} is encrypted or not visible.`,
      code: 'NO_DEFINITION',
    });
  return r.def.trim();
}

export async function mssqlListColumns(
  s: MssqlSession,
  path: ObjectPath,
): Promise<CompletionTable[]> {
  const rows = await s.rows<{ s: string; t: string; kind: string; c: string; dt: string }>(
    `SELECT TOP 50000 c.TABLE_SCHEMA AS s, c.TABLE_NAME AS t, t.TABLE_TYPE AS kind, c.COLUMN_NAME AS c, c.DATA_TYPE AS dt
       FROM ${isc(path.database)}.COLUMNS c
       JOIN ${isc(path.database)}.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
      ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION`,
  );
  const map = new Map<string, CompletionTable>();
  for (const r of rows) {
    const key = `${r.s}.${r.t}`;
    let t = map.get(key);
    if (!t) {
      t = { schema: r.s, name: r.t, kind: /VIEW/i.test(r.kind) ? 'view' : 'table', columns: [] };
      map.set(key, t);
    }
    t.columns.push({ name: r.c, dataType: r.dt });
  }
  return [...map.values()];
}
