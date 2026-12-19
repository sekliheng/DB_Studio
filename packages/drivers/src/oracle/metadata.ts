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
import type { OracleSession } from './session.js';

const str = (v: unknown) => (v == null ? undefined : String(v));
const num = (v: unknown) => (v == null ? undefined : Number(v));
/** The schema to read: the path's, or the session user's. */
export const owner = (p: ObjectPath) => p.schema ?? null;
const OWNER = `NVL(:1, SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA'))`;

export async function oracleServerInfo(s: OracleSession): Promise<ServerInfo> {
  const [v] = await s
    .rows<{ BANNER: string; VERSION: string }>(
      `SELECT banner_full AS banner, version_full AS version FROM product_component_version WHERE ROWNUM = 1`,
    )
    .catch(() =>
      s.rows<{ BANNER: string; VERSION: string }>(
        `SELECT banner AS banner, '' AS version FROM v$version WHERE ROWNUM = 1`,
      ),
    );
  const [u] = await s.rows<{ USR: string; CS: string }>(
    `SELECT USER AS usr, (SELECT value FROM nls_database_parameters WHERE parameter = 'NLS_CHARACTERSET') AS cs FROM dual`,
  );
  let uptime: number | undefined;
  try {
    const [i] = await s.rows<{ SECS: number }>(
      `SELECT ROUND((SYSDATE - startup_time) * 86400) AS secs FROM v$instance`,
    );
    uptime = num(i?.SECS);
  } catch {
    // needs SELECT on V$INSTANCE
  }
  const banner = str(v?.BANNER)?.split('\n')[0] ?? 'Oracle';
  return {
    engine: 'oracle',
    version:
      banner.replace(/ - .*$/, '').replace(/^Oracle Database /, 'Oracle ') +
      (v?.VERSION ? ` ${v.VERSION}` : ''),
    versionNumber: str(v?.VERSION),
    uptimeSeconds: uptime,
    charset: str(u?.CS),
    currentUser: str(u?.USR),
  };
}

/** Oracle schemas are users; system-maintained ones are hidden. */
export async function oracleListSchemas(s: OracleSession): Promise<string[]> {
  const rows = await s.rows<{ USERNAME: string }>(
    `SELECT username FROM all_users WHERE oracle_maintained = 'N' ORDER BY username`,
  );
  return rows.map((r) => r.USERNAME);
}

const OBJECT_TYPES: Partial<Record<ObjectType, string>> = {
  view: 'VIEW',
  materializedView: 'MATERIALIZED VIEW',
  function: 'FUNCTION',
  procedure: 'PROCEDURE',
  package: 'PACKAGE',
  sequence: 'SEQUENCE',
  synonym: 'SYNONYM',
};

const date = (v: unknown) => (v instanceof Date ? v.toISOString() : str(v));

export async function oracleListObjects(
  s: OracleSession,
  path: ObjectPath,
  type: ObjectType,
): Promise<ObjectSummary[]> {
  const base = path.schema ? { schema: path.schema } : {};
  if (type === 'user' || type === 'role') {
    const rows = await s.rows<{ NAME: string }>(
      type === 'user'
        ? `SELECT username AS name FROM all_users WHERE oracle_maintained = 'N' ORDER BY 1`
        : `SELECT role AS name FROM dba_roles WHERE oracle_maintained = 'N' ORDER BY 1`,
    );
    return rows.map((r) => ({ type, name: r.NAME }));
  }
  if (type === 'table') {
    const rows = await s.rows<Record<string, unknown>>(
      // num_rows comes from optimizer statistics (exact counts are on demand in the grid).
      `SELECT t.table_name AS name, t.num_rows AS row_count, c.comments AS cmt, o.created, o.last_ddl_time AS updated
         FROM all_tables t
         JOIN all_objects o ON o.owner = t.owner AND o.object_name = t.table_name AND o.object_type = 'TABLE'
         LEFT JOIN all_tab_comments c ON c.owner = t.owner AND c.table_name = t.table_name
        WHERE t.owner = ${OWNER} AND t.nested = 'NO' AND t.secondary = 'N'
          AND NOT EXISTS (SELECT 1 FROM all_mviews m WHERE m.owner = t.owner AND m.mview_name = t.table_name)
        ORDER BY t.table_name`,
      [owner(path)],
    );
    return rows.map((r) => ({
      ...base,
      type,
      name: String(r.NAME),
      rowCount: num(r.ROW_COUNT),
      comment: str(r.CMT) || undefined,
      createdAt: date(r.CREATED),
      updatedAt: date(r.UPDATED),
    }));
  }
  if (type === 'index') {
    const rows = await s.rows<{ NAME: string; TBL: string }>(
      `SELECT i.index_name AS name, i.table_name AS tbl FROM all_indexes i
        WHERE i.owner = ${OWNER} AND i.index_type NOT IN ('LOB', 'IOT - TOP')
          AND NOT EXISTS (SELECT 1 FROM all_constraints c WHERE c.owner = i.owner AND c.index_name = i.index_name AND c.constraint_type IN ('P', 'U'))
        ORDER BY i.table_name, i.index_name`,
      [owner(path)],
    );
    return rows.map((r) => ({ ...base, type, name: r.NAME, parent: r.TBL }));
  }
  if (type === 'trigger') {
    const rows = await s.rows<{ NAME: string; TBL: string | null }>(
      `SELECT trigger_name AS name, table_name AS tbl FROM all_triggers WHERE owner = ${OWNER} ORDER BY trigger_name`,
      [owner(path)],
    );
    return rows.map((r) => ({ ...base, type, name: r.NAME, ...(r.TBL ? { parent: r.TBL } : {}) }));
  }
  const objType = OBJECT_TYPES[type];
  if (!objType) return [];
  const rows = await s.rows<{ NAME: string; CREATED: Date; UPDATED: Date }>(
    `SELECT object_name AS name, created, last_ddl_time AS updated FROM all_objects
      WHERE owner = ${OWNER} AND object_type = :2 ORDER BY object_name`,
    [owner(path), objType],
  );
  return rows.map((r) => ({
    ...base,
    type,
    name: r.NAME,
    createdAt: date(r.CREATED),
    updatedAt: date(r.UPDATED),
  }));
}

const CHAR_TYPES = /^(N?VARCHAR2|N?CHAR|RAW)$/;

function columnType(
  r: Record<string, unknown>,
): Pick<ColumnDef, 'dataType' | 'length' | 'precision' | 'scale'> {
  const t = String(r.DATA_TYPE);
  if (CHAR_TYPES.test(t)) {
    const len = r.CHAR_USED === 'C' || t.startsWith('N') ? num(r.CHAR_LENGTH) : num(r.DATA_LENGTH);
    return { dataType: t.toLowerCase(), length: len };
  }
  if (t === 'NUMBER') {
    if (r.DATA_PRECISION == null)
      return { dataType: 'number', ...(r.DATA_SCALE === 0 ? { precision: 38, scale: 0 } : {}) };
    return { dataType: 'number', precision: num(r.DATA_PRECISION), scale: num(r.DATA_SCALE) ?? 0 };
  }
  if (t === 'FLOAT') return { dataType: 'float', precision: num(r.DATA_PRECISION) };
  // TIMESTAMP(6) WITH TIME ZONE → "timestamp with time zone" + precision
  const ts = /^TIMESTAMP\((\d)\)(.*)$/.exec(t);
  if (ts) return { dataType: `timestamp${ts[2]!.toLowerCase()}`, precision: Number(ts[1]) };
  return { dataType: t.toLowerCase() };
}

const FK: Record<string, FkAction | undefined> = { CASCADE: 'CASCADE', 'SET NULL': 'SET NULL' };
const NOT_NULL_CHECK = /^"[^"]+" IS NOT NULL$/;

export async function oracleTableStructure(
  s: OracleSession,
  ref: ObjectPath & { name: string },
): Promise<TableStructure> {
  const o = owner(ref);
  const [tbl] = await s.rows<{ OWNER: string; CMT: string | null }>(
    `SELECT t.owner, c.comments AS cmt FROM all_tables t
       LEFT JOIN all_tab_comments c ON c.owner = t.owner AND c.table_name = t.table_name
      WHERE t.owner = ${OWNER} AND t.table_name = :2`,
    [o, ref.name],
  );
  if (!tbl)
    throw new DriverError({ message: `Table ${ref.name} was not found.`, code: 'NOT_FOUND' });
  const params = [tbl.OWNER, ref.name];
  const cols = await s.rows<Record<string, unknown>>(
    `SELECT c.column_name, c.data_type, c.data_length, c.char_length, c.char_used, c.data_precision, c.data_scale,
            c.nullable, c.data_default, c.virtual_column, c.identity_column, c.collation, ic.generation_type,
            cm.comments AS cmt
       FROM all_tab_cols c
       LEFT JOIN all_tab_identity_cols ic ON ic.owner = c.owner AND ic.table_name = c.table_name AND ic.column_name = c.column_name
       LEFT JOIN all_col_comments cm ON cm.owner = c.owner AND cm.table_name = c.table_name AND cm.column_name = c.column_name
      WHERE c.owner = :1 AND c.table_name = :2 AND c.hidden_column = 'NO'
      ORDER BY c.column_id`,
    params,
  );
  const cons = await s.rows<Record<string, unknown>>(
    `SELECT c.constraint_name AS name, c.constraint_type AS type, c.search_condition_vc AS cond, c.generated,
            c.delete_rule, c.index_name, rc.owner AS ref_owner, rc.table_name AS ref_table, cc.column_name AS col,
            rcc.column_name AS ref_col, cc.position
       FROM all_constraints c
       LEFT JOIN all_cons_columns cc ON cc.owner = c.owner AND cc.constraint_name = c.constraint_name
       LEFT JOIN all_constraints rc ON rc.owner = c.r_owner AND rc.constraint_name = c.r_constraint_name
       LEFT JOIN all_cons_columns rcc ON rcc.owner = rc.owner AND rcc.constraint_name = rc.constraint_name AND rcc.position = cc.position
      WHERE c.owner = :1 AND c.table_name = :2 AND c.constraint_type IN ('P', 'U', 'R', 'C')
      ORDER BY c.constraint_name, cc.position`,
    params,
  );
  const idx = await s.rows<Record<string, unknown>>(
    `SELECT i.index_name AS name, i.uniqueness, i.index_type, ic.column_name AS col, ic.descend,
            ie.column_expression AS expr, ic.column_position AS pos
       FROM all_indexes i
       JOIN all_ind_columns ic ON ic.index_owner = i.owner AND ic.index_name = i.index_name
       LEFT JOIN all_ind_expressions ie ON ie.index_owner = i.owner AND ie.index_name = i.index_name AND ie.column_position = ic.column_position
      WHERE i.table_owner = :1 AND i.table_name = :2 AND i.index_type NOT IN ('LOB', 'IOT - TOP')
      ORDER BY i.index_name, ic.column_position`,
    params,
  );
  const trg = await s.rows<Record<string, unknown>>(
    `SELECT trigger_name AS name, trigger_type, triggering_event FROM all_triggers
      WHERE table_owner = :1 AND table_name = :2 ORDER BY trigger_name`,
    params,
  );

  const columns: ColumnDef[] = cols.map((r) => {
    const virtual = r.VIRTUAL_COLUMN === 'YES';
    const def = str(r.DATA_DEFAULT)?.trim();
    const col: ColumnDef = {
      name: String(r.COLUMN_NAME),
      ...columnType(r),
      nullable: r.NULLABLE === 'Y',
      comment: str(r.CMT) || undefined,
    };
    if (virtual && def) col.generated = { expression: def, stored: false };
    else if (r.IDENTITY_COLUMN === 'YES') {
      col.autoIncrement = true;
      col.identity = r.GENERATION_TYPE === 'ALWAYS' ? 'always' : 'byDefault';
    } else if (def && def.toUpperCase() !== 'NULL') col.defaultValue = def;
    return col;
  });

  type C = {
    name: string;
    type: string;
    cond?: string;
    generated: boolean;
    deleteRule?: string;
    index?: string;
    refOwner?: string;
    refTable?: string;
    cols: string[];
    refCols: string[];
  };
  const map = new Map<string, C>();
  for (const r of cons) {
    const name = String(r.NAME);
    let c = map.get(name);
    if (!c) {
      c = {
        name,
        type: String(r.TYPE),
        cond: str(r.COND),
        generated: r.GENERATED === 'GENERATED NAME',
        deleteRule: str(r.DELETE_RULE),
        index: str(r.INDEX_NAME),
        refOwner: str(r.REF_OWNER),
        refTable: str(r.REF_TABLE),
        cols: [],
        refCols: [],
      };
      map.set(name, c);
    }
    if (r.COL) c.cols.push(String(r.COL));
    if (r.REF_COL) c.refCols.push(String(r.REF_COL));
  }
  const all = [...map.values()];
  const pk = all.find((c) => c.type === 'P');
  const constraintIndexes = new Set(all.map((c) => c.index).filter(Boolean));
  const uniques: IndexDef[] = all
    .filter((c) => c.type === 'U')
    .map((c) => ({ name: c.name, columns: c.cols.map((n) => ({ name: n })), unique: true }));
  const foreignKeys: ForeignKeyDef[] = all
    .filter((c) => c.type === 'R')
    .map((c) => ({
      name: c.name,
      columns: c.cols,
      ...(c.refOwner && c.refOwner !== tbl.OWNER ? { refSchema: c.refOwner } : {}),
      refTable: c.refTable ?? '',
      refColumns: c.refCols,
      onDelete: FK[c.deleteRule ?? ''],
    }));
  const checks: CheckDef[] = all
    .filter((c) => c.type === 'C' && c.cond && !(c.generated && NOT_NULL_CHECK.test(c.cond)))
    .map((c) => ({ name: c.name, expression: c.cond! }));

  const ixMap = new Map<string, IndexDef & { bitmap?: boolean }>();
  for (const r of idx) {
    const name = String(r.NAME);
    if (constraintIndexes.has(name)) continue;
    let ix = ixMap.get(name);
    if (!ix) {
      ix = {
        name,
        columns: [],
        unique: r.UNIQUENESS === 'UNIQUE',
        method: String(r.INDEX_TYPE).startsWith('BITMAP') ? 'BITMAP' : undefined,
      };
      ixMap.set(name, ix);
    }
    const expr = str(r.EXPR);
    ix.columns.push(
      expr
        ? {
            name: '',
            expression: expr,
            ...(r.DESCEND === 'DESC' ? { order: 'desc' as const } : {}),
          }
        : { name: String(r.COL), ...(r.DESCEND === 'DESC' ? { order: 'desc' as const } : {}) },
    );
  }

  const triggers: TriggerDef[] = trg.map((r) => {
    const type = String(r.TRIGGER_TYPE);
    return {
      name: String(r.NAME),
      timing: type.startsWith('INSTEAD')
        ? 'INSTEAD OF'
        : type.startsWith('AFTER')
          ? 'AFTER'
          : 'BEFORE',
      events: String(r.TRIGGERING_EVENT)
        .split(/\s+OR\s+/)
        .map((e) => e.trim()) as TriggerDef['events'],
      // Full statement filled in by the DDL reader when needed; the table designer links to the trigger designer.
      body: '',
    };
  });

  return {
    schema: tbl.OWNER,
    name: ref.name,
    columns,
    primaryKey: pk ? { name: pk.generated ? undefined : pk.name, columns: pk.cols } : undefined,
    indexes: [...ixMap.values()],
    uniques,
    foreignKeys,
    checks,
    triggers,
    comment: tbl.CMT ?? undefined,
    options: {},
  };
}

/** DBMS_METADATA DDL without storage clauses. */
export async function oracleMetadataDdl(
  s: OracleSession,
  ref: ObjectRef,
  kind: string,
): Promise<string> {
  const rows = await s.rows<{ DDL: string }>(
    `SELECT DBMS_METADATA.GET_DDL(:1, :2, ${OWNER.replace(':1', ':3')}) AS ddl FROM dual`,
    [kind, ref.name, owner(ref)],
  );
  return (rows[0]?.DDL ?? '').trim();
}

export async function prepareMetadata(s: OracleSession): Promise<void> {
  await s.rows(
    `BEGIN
       DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, 'SEGMENT_ATTRIBUTES', FALSE);
       DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, 'STORAGE', FALSE);
       DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, 'SQLTERMINATOR', TRUE);
       DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, 'PRETTY', TRUE);
     END;`,
  );
}

export async function oracleListColumns(
  s: OracleSession,
  path: ObjectPath,
): Promise<CompletionTable[]> {
  const rows = await s.rows<{ T: string; KIND: string; C: string; DT: string }>(
    `SELECT c.table_name AS t, o.object_type AS kind, c.column_name AS c, c.data_type AS dt
       FROM all_tab_columns c
       JOIN all_objects o ON o.owner = c.owner AND o.object_name = c.table_name AND o.object_type IN ('TABLE', 'VIEW', 'MATERIALIZED VIEW')
      WHERE c.owner = ${OWNER}
      ORDER BY c.table_name, c.column_id
      FETCH FIRST 50000 ROWS ONLY`,
    [owner(path)],
  );
  const map = new Map<string, CompletionTable>();
  for (const r of rows) {
    let t = map.get(r.T);
    if (!t) {
      t = {
        schema: path.schema,
        name: r.T,
        kind: r.KIND === 'TABLE' ? 'table' : 'view',
        columns: [],
      };
      map.set(r.T, t);
    }
    t.columns.push({ name: r.C, dataType: r.DT.toLowerCase() });
  }
  return [...map.values()];
}
