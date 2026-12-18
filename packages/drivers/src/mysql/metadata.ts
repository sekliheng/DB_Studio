import { DriverError, NotSupportedError } from '../common/errors.js';
import type {
  CheckDef,
  ColumnDef,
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
import type { MysqlSession } from './session.js';
import { mysqlDdl } from './ddl.js';

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? undefined : String(v));
const num = (v: unknown) => (v == null || v === '' ? undefined : Number(v));
const date = (v: unknown) => (v == null ? undefined : String(v));

function requireDb(path: ObjectPath): string {
  if (!path.database)
    throw new DriverError({ message: 'A database must be selected', code: 'NO_DATABASE' });
  return path.database;
}

export async function mysqlServerInfo(s: MysqlSession): Promise<ServerInfo> {
  const [info] = await s.rows(
    'SELECT VERSION() AS v, @@version_comment AS c, @@character_set_server AS cs, @@collation_server AS col, CURRENT_USER() AS u, @@hostname AS h',
  );
  const status = await s.rows<{ Variable_name: string; Value: string }>(
    "SHOW GLOBAL STATUS LIKE 'Uptime'",
  );
  const version = String(info?.v ?? '');
  return {
    engine: s.flavor,
    version: `${version}${info?.c ? ` (${String(info.c)})` : ''}`,
    versionNumber: version.split('-')[0],
    uptimeSeconds: num(status[0]?.Value),
    charset: str(info?.cs),
    collation: str(info?.col),
    currentUser: str(info?.u),
    extra: { hostname: String(info?.h ?? '') },
  };
}

export async function mysqlListDatabases(s: MysqlSession): Promise<string[]> {
  const rows = await s.rows<{ Database: string }>('SHOW DATABASES');
  return rows.map((r) => r.Database);
}

export async function mysqlListObjects(
  s: MysqlSession,
  path: ObjectPath,
  type: ObjectType,
): Promise<ObjectSummary[]> {
  if (type === 'user') {
    const rows = await s.rows(
      "SELECT CONCAT(User, '@', Host) AS name FROM mysql.user ORDER BY User, Host",
    );
    return rows.map((r) => ({ type, name: String(r.name) }));
  }
  const db = requireDb(path);
  const base = { database: db };
  switch (type) {
    case 'table': {
      const rows = await s.rows(
        `SELECT TABLE_NAME AS name, TABLE_ROWS AS row_count, DATA_LENGTH + INDEX_LENGTH AS size, ENGINE AS engine,
                TABLE_COMMENT AS comment, CREATE_TIME AS created, UPDATE_TIME AS updated
         FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = ? AND TABLE_TYPE IN ('BASE TABLE', 'SYSTEM VERSIONED')
         ORDER BY TABLE_NAME`,
        [db],
      );
      return rows.map((r) => ({
        ...base,
        type,
        name: String(r.name),
        rowCount: num(r.row_count),
        sizeBytes: num(r.size),
        engine: str(r.engine),
        comment: str(r.comment) || undefined,
        createdAt: date(r.created),
        updatedAt: date(r.updated),
      }));
    }
    case 'view':
    case 'sequence': {
      const tableType = type === 'view' ? 'VIEW' : 'SEQUENCE';
      const rows = await s.rows(
        `SELECT TABLE_NAME AS name, CREATE_TIME AS created FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = ? ORDER BY TABLE_NAME`,
        [db, tableType],
      );
      return rows.map((r) => ({ ...base, type, name: String(r.name), createdAt: date(r.created) }));
    }
    case 'function':
    case 'procedure': {
      const rows = await s.rows(
        `SELECT ROUTINE_NAME AS name, ROUTINE_COMMENT AS comment, CREATED AS created, LAST_ALTERED AS updated
         FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_TYPE = ? ORDER BY ROUTINE_NAME`,
        [db, type.toUpperCase()],
      );
      return rows.map((r) => ({
        ...base,
        type,
        name: String(r.name),
        comment: str(r.comment) || undefined,
        createdAt: date(r.created),
        updatedAt: date(r.updated),
      }));
    }
    case 'trigger': {
      const rows = await s.rows(
        `SELECT TRIGGER_NAME AS name, EVENT_OBJECT_TABLE AS parent, CREATED AS created
         FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME`,
        [db],
      );
      return rows.map((r) => ({
        ...base,
        type,
        name: String(r.name),
        parent: str(r.parent),
        createdAt: date(r.created),
      }));
    }
    case 'event': {
      const rows = await s.rows(
        `SELECT EVENT_NAME AS name, EVENT_COMMENT AS comment, CREATED AS created, LAST_ALTERED AS updated
         FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? ORDER BY EVENT_NAME`,
        [db],
      );
      return rows.map((r) => ({
        ...base,
        type,
        name: String(r.name),
        comment: str(r.comment) || undefined,
        createdAt: date(r.created),
        updatedAt: date(r.updated),
      }));
    }
    case 'index': {
      const rows = await s.rows(
        `SELECT DISTINCT TABLE_NAME AS parent, INDEX_NAME AS name, INDEX_COMMENT AS comment
         FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, INDEX_NAME`,
        [db],
      );
      return rows.map((r) => ({
        ...base,
        type,
        name: String(r.name),
        parent: str(r.parent),
        comment: str(r.comment) || undefined,
      }));
    }
    default:
      throw new NotSupportedError(`Object type "${type}"`, s.flavor);
  }
}

/* ------------------------------------------------------------------------------------------ */

const ACTIONS: FkAction[] = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT'];
const asAction = (v: unknown): FkAction | undefined =>
  ACTIONS.find((a) => a === String(v ?? '').toUpperCase());

const STRINGISH = /char|text|enum|set|binary|blob|date|time|year|json/;

/** information_schema.COLUMN_DEFAULT → SQL expression. MySQL stores literals unquoted, MariaDB quoted. */
function defaultExpr(r: Row, flavor: 'mysql' | 'mariadb'): string | null | undefined {
  const raw = r.default_value;
  if (flavor === 'mariadb') {
    if (raw == null) return undefined;
    return String(raw) === 'NULL' ? null : String(raw);
  }
  if (raw == null) return r.nullable === 'YES' ? null : undefined;
  const v = String(raw);
  const extra = String(r.extra ?? '');
  if (/DEFAULT_GENERATED/i.test(extra) || /^current_timestamp/i.test(v)) {
    return /^current_timestamp/i.test(v) ? v : `(${v})`;
  }
  return STRINGISH.test(String(r.data_type)) ? `'${v.replace(/'/g, "''")}'` : v;
}

export async function mysqlTableStructure(
  s: MysqlSession,
  ref: ObjectPath & { name: string },
): Promise<TableStructure> {
  const db = requireDb(ref);
  const p = [db, ref.name];
  const [tableRows, colRows, idxRows, fkRows, trgRows] = await Promise.all([
    s.rows(
      `SELECT t.ENGINE AS engine, t.ROW_FORMAT AS row_format, t.TABLE_COLLATION AS collation, t.AUTO_INCREMENT AS auto_inc,
              t.TABLE_COMMENT AS comment, t.CREATE_OPTIONS AS create_options, c.CHARACTER_SET_NAME AS charset
       FROM information_schema.TABLES t
       LEFT JOIN information_schema.COLLATION_CHARACTER_SET_APPLICABILITY c ON c.COLLATION_NAME = t.TABLE_COLLATION
       WHERE t.TABLE_SCHEMA = ? AND t.TABLE_NAME = ?`,
      p,
    ),
    s.rows(
      `SELECT COLUMN_NAME AS name, DATA_TYPE AS data_type, COLUMN_TYPE AS column_type,
              CHARACTER_MAXIMUM_LENGTH AS char_len, NUMERIC_PRECISION AS num_prec, NUMERIC_SCALE AS num_scale,
              DATETIME_PRECISION AS dt_prec, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS default_value, EXTRA AS extra,
              CHARACTER_SET_NAME AS charset, COLLATION_NAME AS collation, COLUMN_COMMENT AS comment,
              GENERATION_EXPRESSION AS gen_expr
       FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
      p,
    ),
    s.rows(
      `SELECT INDEX_NAME AS name, NON_UNIQUE AS non_unique, SEQ_IN_INDEX AS seq, COLUMN_NAME AS col, SUB_PART AS sub_part,
              COLLATION AS coll, INDEX_TYPE AS method, INDEX_COMMENT AS comment
              ${s.flavor === 'mysql' ? ', EXPRESSION AS expr' : ''}
       FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
      p,
    ),
    s.rows(
      `SELECT k.CONSTRAINT_NAME AS name, k.COLUMN_NAME AS col, k.REFERENCED_TABLE_SCHEMA AS ref_schema,
              k.REFERENCED_TABLE_NAME AS ref_table, k.REFERENCED_COLUMN_NAME AS ref_col,
              r.UPDATE_RULE AS on_update, r.DELETE_RULE AS on_delete
       FROM information_schema.KEY_COLUMN_USAGE k
       JOIN information_schema.REFERENTIAL_CONSTRAINTS r
         ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
       WHERE k.TABLE_SCHEMA = ? AND k.TABLE_NAME = ? AND k.REFERENCED_TABLE_NAME IS NOT NULL
       ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION`,
      p,
    ),
    s.rows(
      `SELECT TRIGGER_NAME AS name, ACTION_TIMING AS timing, EVENT_MANIPULATION AS event, ACTION_STATEMENT AS body
       FROM information_schema.TRIGGERS WHERE EVENT_OBJECT_SCHEMA = ? AND EVENT_OBJECT_TABLE = ? ORDER BY TRIGGER_NAME`,
      p,
    ),
  ]);
  const t = tableRows[0];
  if (!t)
    throw new DriverError({ message: `Table ${db}.${ref.name} does not exist`, code: 'NOT_FOUND' });

  const checkRows = await s.rows(
    s.flavor === 'mysql'
      ? `SELECT cc.CONSTRAINT_NAME AS name, cc.CHECK_CLAUSE AS expr
         FROM information_schema.TABLE_CONSTRAINTS tc
         JOIN information_schema.CHECK_CONSTRAINTS cc
           ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
         WHERE tc.TABLE_SCHEMA = ? AND tc.TABLE_NAME = ? AND tc.CONSTRAINT_TYPE = 'CHECK' ORDER BY cc.CONSTRAINT_NAME`
      : `SELECT CONSTRAINT_NAME AS name, CHECK_CLAUSE AS expr FROM information_schema.CHECK_CONSTRAINTS
         WHERE CONSTRAINT_SCHEMA = ? AND TABLE_NAME = ? ORDER BY CONSTRAINT_NAME`,
    p,
  );

  const columns: ColumnDef[] = colRows.map((r) => {
    const colType = String(r.column_type);
    const dataType = String(r.data_type);
    const extra = String(r.extra ?? '');
    const genExpr = str(r.gen_expr);
    const c: ColumnDef = {
      name: String(r.name),
      dataType,
      nullable: r.nullable === 'YES',
      defaultValue: genExpr ? undefined : defaultExpr(r, s.flavor),
      autoIncrement: /auto_increment/i.test(extra) || undefined,
      unsigned: /unsigned/i.test(colType) || undefined,
      zerofill: /zerofill/i.test(colType) || undefined,
      charset: str(r.charset),
      collation: str(r.collation),
      comment: str(r.comment) || undefined,
    };
    if (/char|binary/.test(dataType)) c.length = num(r.char_len);
    else if (/^(decimal|numeric)$/.test(dataType)) {
      c.precision = num(r.num_prec);
      c.scale = num(r.num_scale);
    } else if (/^(float|double)$/.test(dataType)) {
      const m = /\((\d+),(\d+)\)/.exec(colType);
      if (m) {
        c.precision = Number(m[1]);
        c.scale = Number(m[2]);
      }
    } else if (/^(datetime|timestamp|time)$/.test(dataType) && num(r.dt_prec))
      c.precision = num(r.dt_prec);
    else if (dataType === 'bit') c.length = num(r.num_prec);
    if (dataType === 'enum' || dataType === 'set') c.enumValues = parseEnum(colType);
    if (genExpr) c.generated = { expression: genExpr, stored: /STORED|PERSISTENT/i.test(extra) };
    const onUpdate = /on update (current_timestamp(\(\d*\))?)/i.exec(extra);
    if (onUpdate) c.onUpdate = onUpdate[1];
    return c;
  });

  const byIndex = new Map<string, Row[]>();
  for (const r of idxRows) {
    const list = byIndex.get(String(r.name)) ?? [];
    list.push(r);
    byIndex.set(String(r.name), list);
  }
  let primaryKey: TableStructure['primaryKey'];
  const indexes: IndexDef[] = [];
  for (const [name, rows] of byIndex) {
    if (name === 'PRIMARY') {
      primaryKey = { name, columns: rows.map((r) => String(r.col)) };
      continue;
    }
    indexes.push({
      name,
      unique: Number(rows[0]!.non_unique) === 0,
      method: str(rows[0]!.method),
      comment: str(rows[0]!.comment) || undefined,
      columns: rows.map((r) => ({
        name: str(r.col) ?? '',
        expression: r.col == null ? str(r.expr) : undefined,
        order: r.coll === 'D' ? 'desc' : 'asc',
        length: num(r.sub_part),
      })),
    });
  }

  const fkMap = new Map<string, ForeignKeyDef>();
  for (const r of fkRows) {
    const name = String(r.name);
    const fk = fkMap.get(name) ?? {
      name,
      columns: [],
      refSchema: str(r.ref_schema) === db ? undefined : str(r.ref_schema),
      refTable: String(r.ref_table),
      refColumns: [],
      onUpdate: asAction(r.on_update),
      onDelete: asAction(r.on_delete),
    };
    fk.columns.push(String(r.col));
    fk.refColumns.push(String(r.ref_col));
    fkMap.set(name, fk);
  }

  const checks: CheckDef[] = checkRows.map((r) => ({
    name: String(r.name),
    expression: String(r.expr),
  }));
  const triggers: TriggerDef[] = trgRows.map((r) => ({
    name: String(r.name),
    timing: String(r.timing) as TriggerDef['timing'],
    events: [String(r.event) as TriggerDef['events'][number]],
    body: String(r.body),
  }));

  const options: Record<string, string> = {};
  for (const [k, v] of Object.entries({
    engine: t.engine,
    charset: t.charset,
    collation: t.collation,
    rowFormat: t.row_format,
    autoIncrement: t.auto_inc,
    createOptions: t.create_options,
  })) {
    if (v != null && v !== '') options[k] = String(v);
  }

  return {
    database: db,
    name: ref.name,
    columns,
    primaryKey,
    indexes,
    foreignKeys: [...fkMap.values()],
    uniques: [],
    checks,
    triggers,
    comment: str(t.comment) || undefined,
    options,
  };
}

function parseEnum(columnType: string): string[] {
  const m = /^(?:enum|set)\((.*)\)$/i.exec(columnType);
  if (!m) return [];
  const out: string[] = [];
  const re = /'((?:[^']|'')*)'/g;
  let x: RegExpExecArray | null;
  while ((x = re.exec(m[1]!))) out.push(x[1]!.replace(/''/g, "'"));
  return out;
}

/* ------------------------------------------------------------------------------------------ */

const SHOW: Partial<Record<ObjectType, [string, string]>> = {
  table: ['TABLE', 'Create Table'],
  view: ['VIEW', 'Create View'],
  function: ['FUNCTION', 'Create Function'],
  procedure: ['PROCEDURE', 'Create Procedure'],
  trigger: ['TRIGGER', 'SQL Original Statement'],
  event: ['EVENT', 'Create Event'],
  sequence: ['SEQUENCE', 'Create Table'],
};

export async function mysqlGetDDL(s: MysqlSession, ref: ObjectRef): Promise<string> {
  const q = mysqlDdl.quoteIdent;
  if (ref.type === 'user') {
    const [user, host = '%'] = ref.name.split('@');
    const rows = await s.rows(`SHOW CREATE USER ${quoteStr(user!)}@${quoteStr(host)}`);
    const grants = await s.rows(`SHOW GRANTS FOR ${quoteStr(user!)}@${quoteStr(host)}`);
    return [Object.values(rows[0] ?? {})[0], ...grants.map((g) => Object.values(g)[0])]
      .map((x) => `${String(x)};`)
      .join('\n');
  }
  if (ref.type === 'index') {
    const table = await mysqlTableStructure(s, { database: ref.database, name: ref.parent ?? '' });
    const idx = table.indexes.find((i) => i.name === ref.name);
    if (ref.name === 'PRIMARY' && table.primaryKey) {
      return `ALTER TABLE ${mysqlDdl.qualify({ database: ref.database, name: table.name })} ADD PRIMARY KEY (${table.primaryKey.columns.map(q).join(', ')});`;
    }
    if (!idx) throw new DriverError({ message: `Index ${ref.name} not found`, code: 'NOT_FOUND' });
    return (
      mysqlDdl.buildCreateIndex({ database: ref.database, name: table.name }, idx).join(';\n') + ';'
    );
  }
  const show = SHOW[ref.type];
  if (!show) throw new NotSupportedError(`DDL for ${ref.type}`, s.flavor);
  const db = requireDb(ref);
  const rows = await s.rows(`SHOW CREATE ${show[0]} ${q(db)}.${q(ref.name)}`);
  const ddl = rows[0]?.[show[1]];
  if (ddl == null) {
    throw new DriverError({
      message: `The server did not return a definition for ${ref.name}. The current user may lack privileges to see it.`,
      code: 'NO_DEFINITION',
    });
  }
  return `${String(ddl)};`;
}

function quoteStr(v: string): string {
  return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}
