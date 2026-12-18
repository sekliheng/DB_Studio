import { DriverError, NotSupportedError } from '../common/errors.js';
import { quoteLiteral } from '../common/sql.js';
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
import type { PgSession } from './session.js';
import { pgDdl } from './ddl.js';

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? undefined : String(v));
const num = (v: unknown) => (v == null || v === '' ? undefined : Number(v));
const iso = (v: unknown) =>
  v == null ? undefined : v instanceof Date ? v.toISOString() : String(v);

function requireSchema(path: ObjectPath): string {
  if (!path.schema)
    throw new DriverError({ message: 'A schema must be selected', code: 'NO_SCHEMA' });
  return path.schema;
}

export async function pgServerInfo(s: PgSession): Promise<ServerInfo> {
  const [r] = await s.rows(`
    SELECT version() AS full_version, current_setting('server_version') AS v,
           current_setting('server_encoding') AS enc,
           (SELECT datcollate FROM pg_database WHERE datname = current_database()) AS coll,
           current_user AS u, current_database() AS db,
           extract(epoch FROM now() - pg_postmaster_start_time())::bigint AS uptime,
           current_setting('max_connections') AS max_conn`);
  return {
    engine: 'postgres',
    version: String(r?.full_version ?? ''),
    versionNumber: str(r?.v),
    uptimeSeconds: num(r?.uptime),
    charset: str(r?.enc),
    collation: str(r?.coll),
    currentUser: str(r?.u),
    extra: { database: String(r?.db ?? ''), maxConnections: Number(r?.max_conn ?? 0) },
  };
}

export async function pgListDatabases(s: PgSession): Promise<string[]> {
  const rows = await s.rows<{ datname: string }>(
    'SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate ORDER BY datname',
  );
  return rows.map((r) => r.datname);
}

export async function pgListSchemas(s: PgSession): Promise<string[]> {
  const rows = await s.rows<{ nspname: string }>(
    `SELECT nspname FROM pg_namespace
     WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
     ORDER BY nspname = 'public' DESC, nspname`,
  );
  return rows.map((r) => r.nspname);
}

const NOT_EXTENSION = (oidCol: string) =>
  `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = ${oidCol} AND d.deptype = 'e')`;

export async function pgListObjects(
  s: PgSession,
  path: ObjectPath,
  type: ObjectType,
): Promise<ObjectSummary[]> {
  if (type === 'user' || type === 'role') {
    const rows = await s.rows(
      `SELECT rolname AS name, shobj_description(oid, 'pg_authid') AS comment FROM pg_roles
       WHERE rolname NOT LIKE 'pg\\_%' AND rolcanlogin = $1 ORDER BY rolname`,
      [type === 'user'],
    );
    return rows.map((r) => ({ type, name: String(r.name), comment: str(r.comment) }));
  }
  const schema = requireSchema(path);
  const base = { database: path.database, schema };
  const relkinds: Partial<Record<ObjectType, string[]>> = {
    table: ['r', 'p'],
    view: ['v'],
    materializedView: ['m'],
    sequence: ['S'],
  };
  const kinds = relkinds[type];
  if (kinds) {
    const rows = await s.rows(
      `SELECT c.relname AS name, c.relkind AS kind,
              CASE WHEN c.relkind IN ('r','p','m') AND c.reltuples >= 0 THEN c.reltuples::bigint END AS row_count,
              CASE WHEN c.relkind IN ('r','p','m') THEN pg_total_relation_size(c.oid) END AS size,
              obj_description(c.oid, 'pg_class') AS comment, c.relpersistence AS persistence
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relkind = ANY($2) AND ${NOT_EXTENSION('c.oid')}
       ORDER BY c.relname`,
      [schema, kinds],
    );
    return rows.map((r) => ({
      ...base,
      type,
      name: String(r.name),
      rowCount: num(r.row_count),
      sizeBytes: num(r.size),
      engine: r.kind === 'p' ? 'partitioned' : r.persistence === 'u' ? 'unlogged' : undefined,
      comment: str(r.comment),
    }));
  }
  switch (type) {
    case 'function':
    case 'procedure': {
      const rows = await s.rows(
        `SELECT p.proname AS name, pg_get_function_identity_arguments(p.oid) AS signature,
                obj_description(p.oid, 'pg_proc') AS comment, l.lanname AS lang
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
         WHERE n.nspname = $1 AND p.prokind = $2 AND ${NOT_EXTENSION('p.oid')}
         ORDER BY p.proname, 2`,
        [schema, type === 'function' ? 'f' : 'p'],
      );
      return rows.map((r) => ({
        ...base,
        type,
        name: String(r.name),
        signature: String(r.signature),
        engine: str(r.lang),
        comment: str(r.comment),
      }));
    }
    case 'trigger': {
      const rows = await s.rows(
        `SELECT t.tgname AS name, c.relname AS parent, obj_description(t.oid, 'pg_trigger') AS comment
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE NOT t.tgisinternal AND n.nspname = $1 ORDER BY t.tgname`,
        [schema],
      );
      return rows.map((r) => ({
        ...base,
        type,
        name: String(r.name),
        parent: str(r.parent),
        comment: str(r.comment),
      }));
    }
    case 'index': {
      const rows = await s.rows(
        `SELECT i.relname AS name, t.relname AS parent, pg_relation_size(i.oid) AS size, am.amname AS method
         FROM pg_index x
         JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_class t ON t.oid = x.indrelid
         JOIN pg_namespace n ON n.oid = i.relnamespace JOIN pg_am am ON am.oid = i.relam
         WHERE n.nspname = $1 ORDER BY t.relname, i.relname`,
        [schema],
      );
      return rows.map((r) => ({
        ...base,
        type,
        name: String(r.name),
        parent: str(r.parent),
        sizeBytes: num(r.size),
        engine: str(r.method),
      }));
    }
    default:
      throw new NotSupportedError(`Object type "${type}"`, 'postgres');
  }
}

/* ------------------------------------------------------------------------------------------ */

const FK_ACTIONS: Record<string, FkAction> = {
  a: 'NO ACTION',
  r: 'RESTRICT',
  c: 'CASCADE',
  n: 'SET NULL',
  d: 'SET DEFAULT',
};

async function relationOid(s: PgSession, schema: string, name: string): Promise<number> {
  const [r] = await s.rows<{ oid: number }>(
    `SELECT c.oid::int AS oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relname = $2`,
    [schema, name],
  );
  if (!r)
    throw new DriverError({
      message: `Relation ${schema}.${name} does not exist`,
      code: 'NOT_FOUND',
    });
  return r.oid;
}

export async function pgTableStructure(
  s: PgSession,
  ref: ObjectPath & { name: string },
): Promise<TableStructure> {
  const schema = requireSchema(ref);
  const oid = await relationOid(s, schema, ref.name);
  const [[tbl], colRows, conRows, idxRows, trgRows] = await Promise.all([
    s.rows(
      `SELECT obj_description(c.oid, 'pg_class') AS comment, c.relpersistence AS persistence, c.relkind AS kind,
              ts.spcname AS tablespace, array_to_string(c.reloptions, ', ') AS reloptions,
              pg_get_partkeydef(c.oid) AS partition_key
       FROM pg_class c LEFT JOIN pg_tablespace ts ON ts.oid = c.reltablespace WHERE c.oid = $1`,
      [oid],
    ),
    s.rows(
      `SELECT a.attname AS name, format_type(a.atttypid, NULL) AS data_type, a.atttypmod AS typmod,
              t.typname AS typname, t.typtype AS typtype, t.oid::int AS type_oid,
              a.attnotnull AS not_null, pg_get_expr(d.adbin, d.adrelid) AS default_expr,
              a.attidentity AS identity, a.attgenerated AS generated, col_description(a.attrelid, a.attnum) AS comment,
              CASE WHEN a.attcollation <> t.typcollation THEN co.collname END AS collation,
              CASE WHEN t.typtype = 'e' THEN
                (SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid) END AS enum_values
       FROM pg_attribute a
       JOIN pg_type t ON t.oid = a.atttypid
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       LEFT JOIN pg_collation co ON co.oid = a.attcollation
       WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped
       ORDER BY a.attnum`,
      [oid],
    ),
    s.rows(
      `SELECT con.conname AS name, con.contype AS type, pg_get_constraintdef(con.oid, true) AS def,
              ARRAY(SELECT a.attname::text FROM unnest(con.conkey) WITH ORDINALITY k(n, i)
                    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n ORDER BY k.i) AS cols,
              rn.nspname AS ref_schema, rc.relname AS ref_table,
              ARRAY(SELECT a.attname::text FROM unnest(con.confkey) WITH ORDINALITY k(n, i)
                    JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.n ORDER BY k.i) AS ref_cols,
              con.confupdtype AS on_update, con.confdeltype AS on_delete
       FROM pg_constraint con
       LEFT JOIN pg_class rc ON rc.oid = con.confrelid
       LEFT JOIN pg_namespace rn ON rn.oid = rc.relnamespace
       WHERE con.conrelid = $1
       ORDER BY con.contype, con.conname`,
      [oid],
    ),
    s.rows(
      `SELECT i.relname AS name, x.indisunique AS is_unique, am.amname AS method,
              pg_get_expr(x.indpred, x.indrelid, true) AS predicate, x.indnkeyatts AS nkeys,
              ARRAY(SELECT pg_get_indexdef(x.indexrelid, k, true) FROM generate_series(1, x.indnkeyatts) k) AS exprs,
              ARRAY(SELECT (x.indoption[k - 1] & 1) = 1 FROM generate_series(1, x.indnkeyatts) k) AS descs,
              ARRAY(SELECT x.indkey[k - 1] FROM generate_series(1, x.indnkeyatts) k) AS attnums,
              obj_description(i.oid, 'pg_class') AS comment
       FROM pg_index x
       JOIN pg_class i ON i.oid = x.indexrelid JOIN pg_am am ON am.oid = i.relam
       WHERE x.indrelid = $1
         AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = x.indexrelid AND c.conrelid = x.indrelid AND c.contype IN ('p','u','x'))
       ORDER BY i.relname`,
      [oid],
    ),
    s.rows(
      `SELECT t.tgname AS name, t.tgtype AS tgtype, pg_get_triggerdef(t.oid, true) AS def
       FROM pg_trigger t WHERE t.tgrelid = $1 AND NOT t.tgisinternal ORDER BY t.tgname`,
      [oid],
    ),
  ]);

  const columns: ColumnDef[] = colRows.map((r) => {
    const typmod = Number(r.typmod);
    const typname = String(r.typname);
    const c: ColumnDef = {
      name: String(r.name),
      dataType: String(r.data_type),
      nullable: !r.not_null,
      comment: str(r.comment),
      collation: str(r.collation),
    };
    if (typmod >= 0) {
      if (['varchar', 'bpchar', 'bit', 'varbit'].includes(typname))
        c.length = typname.startsWith('bit') || typname === 'varbit' ? typmod : typmod - 4;
      else if (typname === 'numeric') {
        c.precision = ((typmod - 4) >> 16) & 0xffff;
        c.scale = (typmod - 4) & 0xffff;
      } else if (['timestamp', 'timestamptz', 'time', 'timetz', 'interval'].includes(typname))
        c.precision = typmod & 0xffff;
    }
    const def = str(r.default_expr);
    if (r.generated === 's' && def) c.generated = { expression: def, stored: true };
    else if (r.identity === 'a' || r.identity === 'd') {
      c.autoIncrement = true;
      c.identity = r.identity === 'a' ? 'always' : 'byDefault';
    } else if (def) {
      c.defaultValue = def;
      if (/^nextval\(/.test(def)) c.autoIncrement = true;
    }
    if (Array.isArray(r.enum_values)) c.enumValues = r.enum_values as string[];
    return c;
  });

  let primaryKey: TableStructure['primaryKey'];
  const uniques: IndexDef[] = [];
  const foreignKeys: ForeignKeyDef[] = [];
  const checks: CheckDef[] = [];
  for (const r of conRows) {
    const cols = (r.cols as string[]) ?? [];
    switch (r.type) {
      case 'p':
        primaryKey = { name: String(r.name), columns: cols };
        break;
      case 'u':
        uniques.push({
          name: String(r.name),
          unique: true,
          columns: cols.map((name) => ({ name })),
        });
        break;
      case 'f':
        foreignKeys.push({
          name: String(r.name),
          columns: cols,
          refSchema: str(r.ref_schema) === schema ? undefined : str(r.ref_schema),
          refTable: String(r.ref_table),
          refColumns: (r.ref_cols as string[]) ?? [],
          onUpdate: FK_ACTIONS[String(r.on_update)],
          onDelete: FK_ACTIONS[String(r.on_delete)],
        });
        break;
      case 'c': {
        const m = /^CHECK \((.*)\)( NO INHERIT)?$/s.exec(String(r.def));
        checks.push({ name: String(r.name), expression: m ? m[1]! : String(r.def) });
        break;
      }
    }
  }

  const colNames = new Map(columns.map((c, i) => [i + 1, c.name]));
  const indexes: IndexDef[] = idxRows.map((r) => ({
    name: String(r.name),
    unique: Boolean(r.is_unique),
    method: str(r.method),
    where: str(r.predicate),
    comment: str(r.comment),
    columns: (r.exprs as string[]).map((expr, k) => {
      const attnum = Number((r.attnums as number[])[k]);
      const desc = (r.descs as boolean[])[k];
      return attnum > 0
        ? { name: colNames.get(attnum) ?? expr, order: desc ? 'desc' : 'asc' }
        : { name: '', expression: expr, order: desc ? 'desc' : 'asc' };
    }),
  }));

  const triggers: TriggerDef[] = trgRows.map((r) => {
    const t = Number(r.tgtype);
    const events: TriggerDef['events'] = [];
    if (t & 4) events.push('INSERT');
    if (t & 8) events.push('DELETE');
    if (t & 16) events.push('UPDATE');
    if (t & 32) events.push('TRUNCATE');
    return {
      name: String(r.name),
      timing: t & 64 ? 'INSTEAD OF' : t & 2 ? 'BEFORE' : 'AFTER',
      events,
      body: String(r.def),
    };
  });

  const options: Record<string, string> = {};
  if (tbl?.persistence === 'u') options.unlogged = 'true';
  if (tbl?.tablespace) options.tablespace = String(tbl.tablespace);
  if (tbl?.reloptions) options.storageParameters = String(tbl.reloptions);
  if (tbl?.partition_key) options.partitionBy = String(tbl.partition_key);

  return {
    database: ref.database,
    schema,
    name: ref.name,
    columns,
    primaryKey,
    indexes,
    foreignKeys,
    uniques,
    checks,
    triggers,
    comment: str(tbl?.comment),
    options,
  };
}

/* ------------------------------------------------------------------------------------------ */

export async function pgGetDDL(s: PgSession, ref: ObjectRef): Promise<string> {
  const q = pgDdl.quoteIdent;
  switch (ref.type) {
    case 'table':
      return pgTableDDL(s, requireSchema(ref), ref.name);
    case 'view':
    case 'materializedView': {
      const oid = await relationOid(s, requireSchema(ref), ref.name);
      const [r] = await s.rows(
        `SELECT pg_get_viewdef($1::oid, true) AS def, obj_description($1::oid, 'pg_class') AS comment`,
        [oid],
      );
      const kw = ref.type === 'view' ? 'CREATE OR REPLACE VIEW' : 'CREATE MATERIALIZED VIEW';
      let out = `${kw} ${pgDdl.qualify(ref)} AS\n${String(r?.def).trimEnd().replace(/;$/, '')};`;
      if (r?.comment)
        out += `\n\nCOMMENT ON ${ref.type === 'view' ? 'VIEW' : 'MATERIALIZED VIEW'} ${pgDdl.qualify(ref)} IS ${quoteLiteral(String(r.comment))};`;
      return out;
    }
    case 'function':
    case 'procedure': {
      const schema = requireSchema(ref);
      const rows = await s.rows(
        `SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = $1 AND p.proname = $2
           AND ($3::text IS NULL OR pg_get_function_identity_arguments(p.oid) = $3)
         ORDER BY pg_get_function_identity_arguments(p.oid) LIMIT 1`,
        [schema, ref.name, ref.signature ?? null],
      );
      if (!rows[0])
        throw new DriverError({ message: `${ref.type} ${ref.name} not found`, code: 'NOT_FOUND' });
      return `${String(rows[0].def).trimEnd()};`;
    }
    case 'trigger': {
      const rows = await s.rows(
        `SELECT pg_get_triggerdef(t.oid, true) AS def FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = $1 AND t.tgname = $2 AND ($3::text IS NULL OR c.relname = $3) LIMIT 1`,
        [requireSchema(ref), ref.name, ref.parent ?? null],
      );
      if (!rows[0])
        throw new DriverError({ message: `Trigger ${ref.name} not found`, code: 'NOT_FOUND' });
      return `${String(rows[0].def)};`;
    }
    case 'index': {
      const oid = await relationOid(s, requireSchema(ref), ref.name);
      const [r] = await s.rows('SELECT pg_get_indexdef($1::oid) AS def', [oid]);
      return `${String(r?.def)};`;
    }
    case 'sequence': {
      const [r] = await s.rows(
        `SELECT data_type, start_value, min_value, max_value, increment_by, cycle, cache_size
         FROM pg_sequences WHERE schemaname = $1 AND sequencename = $2`,
        [requireSchema(ref), ref.name],
      );
      if (!r)
        throw new DriverError({ message: `Sequence ${ref.name} not found`, code: 'NOT_FOUND' });
      return (
        `CREATE SEQUENCE ${pgDdl.qualify(ref)}\n  AS ${String(r.data_type)}\n  INCREMENT BY ${String(r.increment_by)}\n` +
        `  MINVALUE ${String(r.min_value)}\n  MAXVALUE ${String(r.max_value)}\n  START WITH ${String(r.start_value)}\n` +
        `  CACHE ${String(r.cache_size)}${r.cycle ? '\n  CYCLE' : ''};`
      );
    }
    case 'user':
    case 'role': {
      const [r] = await s.rows(
        `SELECT rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls,
                rolconnlimit, rolvaliduntil FROM pg_roles WHERE rolname = $1`,
        [ref.name],
      );
      if (!r) throw new DriverError({ message: `Role ${ref.name} not found`, code: 'NOT_FOUND' });
      const flag = (v: unknown, yes: string) => (v ? yes : `NO${yes}`);
      const parts = [
        flag(r.rolcanlogin, 'LOGIN'),
        flag(r.rolsuper, 'SUPERUSER'),
        flag(r.rolcreatedb, 'CREATEDB'),
        flag(r.rolcreaterole, 'CREATEROLE'),
        flag(r.rolinherit, 'INHERIT'),
        flag(r.rolreplication, 'REPLICATION'),
        flag(r.rolbypassrls, 'BYPASSRLS'),
        `CONNECTION LIMIT ${String(r.rolconnlimit)}`,
      ];
      if (r.rolvaliduntil) parts.push(`VALID UNTIL ${quoteLiteral(iso(r.rolvaliduntil)!)}`);
      return `CREATE ROLE ${q(ref.name)} WITH ${parts.join(' ')};`;
    }
    default:
      throw new NotSupportedError(`DDL for ${ref.type}`, 'postgres');
  }
}

async function pgTableDDL(s: PgSession, schema: string, name: string): Promise<string> {
  const q = pgDdl.quoteIdent;
  const oid = await relationOid(s, schema, name);
  const qualified = pgDdl.qualify({ schema, name });
  const [cols, cons, idx, trg, [meta]] = await Promise.all([
    s.rows(
      `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
              pg_get_expr(d.adbin, d.adrelid) AS def, a.attidentity AS identity, a.attgenerated AS generated,
              CASE WHEN a.attcollation <> t.typcollation THEN co.collname END AS collation,
              col_description(a.attrelid, a.attnum) AS comment
       FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       LEFT JOIN pg_collation co ON co.oid = a.attcollation
       WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
      [oid],
    ),
    s.rows(
      `SELECT conname AS name, pg_get_constraintdef(oid, true) AS def FROM pg_constraint
       WHERE conrelid = $1 ORDER BY CASE contype WHEN 'p' THEN 0 WHEN 'u' THEN 1 WHEN 'c' THEN 2 WHEN 'x' THEN 3 ELSE 4 END, conname`,
      [oid],
    ),
    s.rows(
      `SELECT pg_get_indexdef(x.indexrelid) AS def FROM pg_index x
       WHERE x.indrelid = $1 AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = x.indexrelid AND c.conrelid = x.indrelid)
       ORDER BY 1`,
      [oid],
    ),
    s.rows(
      'SELECT pg_get_triggerdef(oid, true) AS def FROM pg_trigger WHERE tgrelid = $1 AND NOT tgisinternal ORDER BY tgname',
      [oid],
    ),
    s.rows(
      `SELECT obj_description(c.oid, 'pg_class') AS comment, c.relpersistence AS persistence,
              pg_get_partkeydef(c.oid) AS partkey
       FROM pg_class c WHERE c.oid = $1`,
      [oid],
    ),
  ]);

  const lines: string[] = cols.map((c: Row) => {
    let line = `  ${q(String(c.name))} ${String(c.type)}`;
    if (c.collation) line += ` COLLATE ${q(String(c.collation))}`;
    if (c.generated === 's') line += ` GENERATED ALWAYS AS (${String(c.def)}) STORED`;
    else if (c.identity === 'a') line += ' GENERATED ALWAYS AS IDENTITY';
    else if (c.identity === 'd') line += ' GENERATED BY DEFAULT AS IDENTITY';
    else if (c.def != null) line += ` DEFAULT ${String(c.def)}`;
    if (c.not_null) line += ' NOT NULL';
    return line;
  });
  for (const c of cons) lines.push(`  CONSTRAINT ${q(String(c.name))} ${String(c.def)}`);

  const unlogged = meta?.persistence === 'u' ? 'UNLOGGED ' : '';
  const out = [
    `CREATE ${unlogged}TABLE ${qualified} (\n${lines.join(',\n')}\n)${meta?.partkey ? ` PARTITION BY ${String(meta.partkey)}` : ''};`,
  ];
  for (const i of idx) out.push(`${String(i.def)};`);
  if (meta?.comment)
    out.push(`COMMENT ON TABLE ${qualified} IS ${quoteLiteral(String(meta.comment))};`);
  for (const c of cols) {
    if (c.comment)
      out.push(
        `COMMENT ON COLUMN ${qualified}.${q(String(c.name))} IS ${quoteLiteral(String(c.comment))};`,
      );
  }
  for (const t of trg) out.push(`${String(t.def)};`);
  return out.join('\n\n');
}
