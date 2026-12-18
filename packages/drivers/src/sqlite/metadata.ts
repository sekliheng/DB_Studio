import { DriverError } from '../common/errors.js';
import type {
  CheckDef,
  ColumnDef,
  CompletionTable,
  FkAction,
  ForeignKeyDef,
  IndexColumn,
  IndexDef,
  ObjectPath,
  ObjectRef,
  ObjectSummary,
  ObjectType,
  ServerInfo,
  TableStructure,
  TriggerDef,
} from '../types.js';
import { parenBody, parseCreateTable, splitTopLevel, triggerParts } from './parse.js';
import type { SqliteSession } from './session.js';

/** `main` unless the path names an attached database. */
export const dbOf = (p: ObjectPath) => p.database || 'main';

/** The schema table of one database, safely quoted. */
const master = (db: string) => `"${db.replace(/"/g, '""')}".sqlite_schema`;

export async function sqliteServerInfo(s: SqliteSession): Promise<ServerInfo> {
  const [v] = s.rows<{ v: string }>('SELECT sqlite_version() AS v');
  const [enc] = s.rows<{ encoding: string }>('PRAGMA encoding');
  return {
    engine: 'sqlite',
    version: `SQLite ${v?.v ?? ''}`.trim(),
    versionNumber: v?.v,
    charset: enc?.encoding,
    extra: { file: s.path },
  };
}

export async function sqliteListDatabases(s: SqliteSession): Promise<string[]> {
  return s
    .rows<{ name: string }>('PRAGMA database_list')
    .map((r) => r.name)
    .filter((n) => n !== 'temp');
}

const TYPE_MAP: Partial<Record<ObjectType, string>> = {
  table: 'table',
  view: 'view',
  trigger: 'trigger',
  index: 'index',
};

export async function sqliteListObjects(
  s: SqliteSession,
  path: ObjectPath,
  type: ObjectType,
): Promise<ObjectSummary[]> {
  const kind = TYPE_MAP[type];
  if (!kind) return [];
  const db = dbOf(path);
  const rows = s.rows<{ name: string; tbl_name: string; sql: string | null }>(
    `SELECT name, tbl_name, sql FROM ${master(db)}
      WHERE type = ? AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
      ORDER BY name`,
    [kind],
  );
  const base = path.database ? { database: path.database } : {};
  return rows.map((r) => ({
    ...base,
    type,
    name: r.name,
    ...(type === 'trigger' || type === 'index' ? { parent: r.tbl_name } : {}),
  }));
}

/** "VARCHAR(100)" -> { dataType: 'varchar', length: 100 }; "NUMERIC(10, 2)" -> precision/scale. */
export function parseDeclaredType(
  t: string,
): Pick<ColumnDef, 'dataType' | 'length' | 'precision' | 'scale'> {
  const m = /^\s*([^(]*?)\s*(?:\(\s*([+-]?\d+)\s*(?:,\s*([+-]?\d+)\s*)?\))?\s*$/.exec(t);
  if (!m) return { dataType: t.toLowerCase() };
  const dataType = (m[1] ?? '').toLowerCase();
  if (m[2] == null) return { dataType };
  if (m[3] != null) return { dataType, precision: Number(m[2]), scale: Number(m[3]) };
  return /char|text|clob|binary|blob/.test(dataType)
    ? { dataType, length: Number(m[2]) }
    : { dataType, precision: Number(m[2]) };
}

const FK_ACTIONS: FkAction[] = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT'];
const fkAction = (v: string): FkAction | undefined => {
  const a = v.toUpperCase() as FkAction;
  return FK_ACTIONS.includes(a) && a !== 'NO ACTION' ? a : undefined;
};

/** Column list of a CREATE INDEX statement, for expression columns and partial-index WHERE. */
function indexSqlParts(sql: string | null): { columns: string[]; where?: string } {
  if (!sql) return { columns: [] };
  const on = /\bON\s+/i.exec(sql);
  const p = on ? parenBody(sql, on.index) : undefined;
  if (!p) return { columns: [] };
  const where = /^\s*WHERE\s+([\s\S]+)$/i.exec(sql.slice(p.end + 1))?.[1]?.trim();
  return { columns: splitTopLevel(p.body), where };
}

function readIndex(
  s: SqliteSession,
  db: string,
  name: string,
  sql: string | null,
): { columns: IndexColumn[]; where?: string } {
  const parts = indexSqlParts(sql);
  const cols = s
    .rows<{ seqno: number; cid: number; name: string | null; desc: number; key: number }>(
      'SELECT seqno, cid, name, desc, key FROM pragma_index_xinfo(?, ?) ORDER BY seqno',
      [name, db],
    )
    .filter((c) => c.key);
  return {
    where: parts.where,
    columns: cols.map((c, i) => {
      const order = c.desc ? ('desc' as const) : undefined;
      if (c.cid === -2) {
        const expr = (parts.columns[i] ?? '').replace(/\s+(ASC|DESC)\s*$/i, '');
        return { name: '', expression: expr, order };
      }
      return { name: c.name ?? '', order };
    }),
  };
}

export async function sqliteTableStructure(
  s: SqliteSession,
  ref: ObjectPath & { name: string },
): Promise<TableStructure> {
  const db = dbOf(ref);
  const [row] = s.rows<{ sql: string }>(
    `SELECT sql FROM ${master(db)} WHERE type = 'table' AND name = ?`,
    [ref.name],
  );
  if (!row)
    throw new DriverError({ message: `Table ${ref.name} was not found.`, code: 'NOT_FOUND' });
  const parsed = parseCreateTable(row.sql);

  const cols = s.rows<{
    name: string;
    type: string;
    notnull: number;
    dflt_value: string | null;
    pk: number;
    hidden: number;
  }>(
    'SELECT name, type, "notnull", dflt_value, pk, hidden FROM pragma_table_xinfo(?, ?) ORDER BY cid',
    [ref.name, db],
  );
  const pkCols = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
  const rowidAlias =
    pkCols.length === 1 && pkCols[0]!.type.toUpperCase() === 'INTEGER' && !parsed.withoutRowid;

  const columns: ColumnDef[] = cols
    .filter((c) => c.hidden !== 1)
    .map((c) => {
      const gen = parsed.generated.get(c.name);
      const col: ColumnDef = {
        name: c.name,
        ...parseDeclaredType(c.type),
        // A rowid alias can never hold NULL, whatever the declaration says.
        nullable: !c.notnull && !(rowidAlias && c.pk === 1),
        defaultValue: c.dflt_value ?? undefined,
      };
      if (rowidAlias && c.pk === 1 && parsed.autoIncrement) col.autoIncrement = true;
      if (gen && (c.hidden === 2 || c.hidden === 3))
        col.generated = { expression: gen.expression, stored: c.hidden === 3 };
      return col;
    });

  const idxRows = s.rows<{ name: string; unique: number; origin: string; partial: number }>(
    'SELECT name, "unique", origin, partial FROM pragma_index_list(?, ?)',
    [ref.name, db],
  );
  const idxSql = new Map(
    s
      .rows<{ name: string; sql: string | null }>(
        `SELECT name, sql FROM ${master(db)} WHERE type = 'index' AND tbl_name = ?`,
        [ref.name],
      )
      .map((r) => [r.name, r.sql]),
  );
  const indexes: IndexDef[] = [];
  const uniques: IndexDef[] = [];
  for (const i of idxRows.sort((a, b) => a.name.localeCompare(b.name))) {
    if (i.origin === 'pk') continue;
    const { columns: ic, where } = readIndex(s, db, i.name, idxSql.get(i.name) ?? null);
    if (i.origin === 'u') {
      const key = ic.map((c) => c.name).join(',');
      uniques.push({ name: parsed.uniqueNames.get(key) ?? i.name, columns: ic, unique: true });
    } else {
      indexes.push({ name: i.name, columns: ic, unique: Boolean(i.unique), where });
    }
  }

  const fkRows = s.rows<{
    id: number;
    seq: number;
    table: string;
    from: string;
    to: string | null;
    on_update: string;
    on_delete: string;
  }>(
    'SELECT id, seq, "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list(?, ?) ORDER BY id, seq',
    [ref.name, db],
  );
  const fkMap = new Map<number, ForeignKeyDef>();
  for (const f of fkRows) {
    let fk = fkMap.get(f.id);
    if (!fk) {
      fk = {
        name: `fk_${ref.name}_${f.id}`,
        columns: [],
        refTable: f.table,
        refColumns: [],
        onUpdate: fkAction(f.on_update),
        onDelete: fkAction(f.on_delete),
      };
      fkMap.set(f.id, fk);
    }
    fk.columns.push(f.from);
    if (f.to) fk.refColumns.push(f.to);
  }
  // A foreign key without target columns references the parent's primary key.
  for (const fk of fkMap.values()) {
    if (fk.refColumns.length) continue;
    fk.refColumns = s
      .rows<{ name: string; pk: number }>(
        'SELECT name, pk FROM pragma_table_info(?, ?) WHERE pk > 0 ORDER BY pk',
        [fk.refTable, db],
      )
      .map((r) => r.name);
  }

  let n = 0;
  const checks: CheckDef[] = [
    ...parsed.columnChecks.map((c) => ({
      name: c.name ?? `ck_${ref.name}_${++n}`,
      expression: c.expression,
    })),
    ...parsed.checks.map((c) => ({
      name: c.name ?? `ck_${ref.name}_${++n}`,
      expression: c.expression,
    })),
  ];

  const triggers: TriggerDef[] = s
    .rows<{ name: string; sql: string }>(
      `SELECT name, sql FROM ${master(db)} WHERE type = 'trigger' AND tbl_name = ? ORDER BY name`,
      [ref.name],
    )
    .map((t) => {
      const p = triggerParts(t.sql);
      // The whole statement is kept so a table rebuild can re-create the trigger exactly.
      return { name: t.name, timing: p.timing, events: p.events, body: t.sql.trim() };
    });

  const options: Record<string, string> = {};
  if (parsed.strict) options.strict = 'true';
  if (parsed.withoutRowid) options.withoutRowid = 'true';

  return {
    ...(ref.database ? { database: ref.database } : {}),
    name: ref.name,
    columns,
    primaryKey: pkCols.length
      ? { ...(parsed.pkName ? { name: parsed.pkName } : {}), columns: pkCols.map((c) => c.name) }
      : undefined,
    indexes,
    uniques,
    foreignKeys: [...fkMap.values()],
    checks,
    triggers,
    options,
  };
}

export async function sqliteGetDDL(s: SqliteSession, ref: ObjectRef): Promise<string> {
  const kind = TYPE_MAP[ref.type];
  if (!kind)
    throw new DriverError({ message: `SQLite has no ${ref.type} objects.`, code: 'NOT_SUPPORTED' });
  const rows = s.rows<{ sql: string | null }>(
    `SELECT sql FROM ${master(dbOf(ref))} WHERE type = ? AND name = ?`,
    [kind, ref.name],
  );
  const sql = rows[0]?.sql;
  if (!sql) {
    if (rows.length && kind === 'index')
      return `-- ${ref.name} is created automatically by a PRIMARY KEY or UNIQUE constraint.`;
    throw new DriverError({ message: `${ref.type} ${ref.name} was not found.`, code: 'NOT_FOUND' });
  }
  return `${sql.trim()};`;
}

export async function sqliteListColumns(
  s: SqliteSession,
  path: ObjectPath,
): Promise<CompletionTable[]> {
  const db = dbOf(path);
  const rows = s.rows<{ t: string; kind: string; c: string; dt: string }>(
    `SELECT m.name AS t, m.type AS kind, c.name AS c, c.type AS dt
       FROM ${master(db)} m, pragma_table_info(m.name, ?) c
      WHERE m.type IN ('table', 'view') AND m.name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
      ORDER BY m.name, c.cid
      LIMIT 50000`,
    [db],
  );
  const map = new Map<string, CompletionTable>();
  for (const r of rows) {
    let t = map.get(r.t);
    if (!t) {
      t = { name: r.t, kind: r.kind === 'view' ? 'view' : 'table', columns: [] };
      map.set(r.t, t);
    }
    t.columns.push({ name: r.c, dataType: r.dt.toLowerCase() });
  }
  return [...map.values()];
}

/** Editable definitions: views and triggers (SQLite has no routines, events or sequences). */
export async function sqliteDefinition(s: SqliteSession, ref: ObjectRef) {
  const db = dbOf(ref);
  const kind = TYPE_MAP[ref.type];
  const [row] = s.rows<{ sql: string; tbl_name: string }>(
    `SELECT sql, tbl_name FROM ${master(db)} WHERE type = ? AND name = ?`,
    [kind ?? '', ref.name],
  );
  if (!row)
    throw new DriverError({ message: `${ref.type} ${ref.name} was not found.`, code: 'NOT_FOUND' });
  const base = ref.database ? { database: ref.database } : {};
  if (ref.type === 'view') {
    const m = /\bAS\s+([\s\S]*)$/i.exec(row.sql.replace(/^[\s\S]*?\bVIEW\b/i, ''));
    return {
      type: 'view' as const,
      view: { ...base, name: ref.name, definition: (m?.[1] ?? '').trim() },
    };
  }
  if (ref.type === 'trigger') {
    const p = triggerParts(row.sql);
    return {
      type: 'trigger' as const,
      trigger: {
        ...base,
        name: ref.name,
        table: row.tbl_name,
        timing: p.timing,
        events: p.events,
        updateColumns: p.updateColumns,
        forEach: 'ROW' as const,
        when: p.when,
        body: p.body,
      },
    };
  }
  throw new DriverError({ message: `SQLite has no ${ref.type} objects.`, code: 'NOT_SUPPORTED' });
}
