import { DriverError, NotSupportedError } from '../common/errors.js';
import type {
  ObjectDefinition,
  ObjectRef,
  PrivilegeCatalog,
  PrivilegeGrant,
  RoutineDef,
  RoutineParam,
  UserDef,
} from '@dbstudio/shared';
import type { PgSession } from './session.js';

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null || v === '' ? undefined : String(v));

function notFound(ref: ObjectRef): never {
  throw new DriverError({ message: `${ref.type} ${ref.name} was not found`, code: 'NOT_FOUND' });
}

export const PG_PRIVILEGES: PrivilegeCatalog = {
  database: ['CONNECT', 'CREATE', 'TEMPORARY'],
  schema: ['USAGE', 'CREATE'],
  table: ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'],
  column: ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'],
  sequence: ['USAGE', 'SELECT', 'UPDATE'],
  routine: ['EXECUTE'],
};

/** Split at top-level commas (outside parentheses and quotes). */
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const MODES: Record<string, RoutineParam['mode']> = {
  i: 'IN',
  o: 'OUT',
  b: 'INOUT',
  v: 'VARIADIC',
};

export async function pgDefinition(s: PgSession, ref: ObjectRef): Promise<ObjectDefinition> {
  const schema = ref.schema ?? 'public';
  switch (ref.type) {
    case 'view':
    case 'materializedView': {
      const [r] = await s.rows<Row>(
        `SELECT pg_get_viewdef(c.oid, true) AS def, c.relkind AS kind, c.reloptions AS opts,
                obj_description(c.oid, 'pg_class') AS comment
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('v', 'm')`,
        [schema, ref.name],
      );
      if (!r) notFound(ref);
      const opts = ((r.opts as string[] | null) ?? []).join(',');
      const check = /check_option=(local|cascaded)/.exec(opts)?.[1];
      return {
        type: r.kind === 'm' ? 'materializedView' : 'view',
        view: {
          database: ref.database,
          schema,
          name: ref.name,
          definition: String(r.def).trim().replace(/;$/, ''),
          materialized: r.kind === 'm',
          checkOption: check ? (check.toUpperCase() as 'LOCAL' | 'CASCADED') : 'NONE',
          security: /security_invoker=(true|on)/.test(opts) ? 'INVOKER' : undefined,
          comment: str(r.comment),
        },
      };
    }
    case 'function':
    case 'procedure': {
      const [r] = await s.rows<Row>(
        `SELECT p.prokind AS kind, p.prosrc AS body, l.lanname AS lang, p.provolatile AS vol,
                p.prosecdef AS secdef, pg_get_function_result(p.oid) AS returns,
                coalesce(p.proallargtypes::int[], p.proargtypes::int[]) AS types,
                p.proargmodes::text[] AS modes, p.proargnames AS names,
                pg_get_expr(p.proargdefaults, 0) AS defaults, p.pronargdefaults AS ndefaults,
                ARRAY(SELECT format_type(t, NULL) FROM unnest(coalesce(p.proallargtypes::int[], p.proargtypes::int[])) t) AS type_names,
                obj_description(p.oid, 'pg_proc') AS comment
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
         WHERE n.nspname = $1 AND p.proname = $2
           AND pg_get_function_identity_arguments(p.oid) = $3`,
        [schema, ref.name, ref.signature ?? ''],
      );
      if (!r) notFound(ref);
      const typeNames = (r.type_names as string[]) ?? [];
      const modes = (r.modes as string[] | null) ?? typeNames.map(() => 'i');
      const names = (r.names as string[] | null) ?? [];
      const defaults = r.defaults ? splitTopLevel(String(r.defaults)) : [];
      // Defaults belong to the last N input arguments.
      const inputIdx = modes
        .map((m, i) => (m === 'i' || m === 'b' || m === 'v' ? i : -1))
        .filter((i) => i >= 0);
      const withDefault = inputIdx.slice(inputIdx.length - defaults.length);
      const params: RoutineParam[] = typeNames
        .map((type, i) => ({
          mode: MODES[modes[i] ?? 'i'],
          name: names[i] ?? '',
          dataType: type,
          defaultValue: withDefault.includes(i) ? defaults[withDefault.indexOf(i)] : undefined,
        }))
        // RETURNS TABLE columns appear as mode 't'; they belong to the return type.
        .filter((_, i) => modes[i] !== 't');
      const routine: RoutineDef = {
        database: ref.database,
        schema,
        kind: r.kind === 'p' ? 'procedure' : 'function',
        name: ref.name,
        params,
        returns: r.kind === 'p' ? undefined : str(r.returns),
        language: String(r.lang),
        body: String(r.body ?? ''),
        volatility: r.vol === 'i' ? 'IMMUTABLE' : r.vol === 's' ? 'STABLE' : 'VOLATILE',
        security: r.secdef ? 'DEFINER' : 'INVOKER',
        comment: str(r.comment),
      };
      return { type: routine.kind, routine };
    }
    case 'trigger': {
      const [r] = await s.rows<Row>(
        `SELECT c.relname AS tbl, t.tgtype AS tgtype, pg_get_triggerdef(t.oid, true) AS def,
                p.proname AS fn, fn.nspname AS fn_schema, p.prosrc AS body, l.lanname AS lang,
                ARRAY(SELECT a.attname FROM unnest(t.tgattr::int2[]) k JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attnum = k)::text[] AS cols
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_proc p ON p.oid = t.tgfoid JOIN pg_namespace fn ON fn.oid = p.pronamespace
         JOIN pg_language l ON l.oid = p.prolang
         WHERE n.nspname = $1 AND t.tgname = $2 AND ($3::text IS NULL OR c.relname = $3) AND NOT t.tgisinternal`,
        [schema, ref.name, ref.parent ?? null],
      );
      if (!r) notFound(ref);
      const t = Number(r.tgtype);
      const events: ('INSERT' | 'UPDATE' | 'DELETE' | 'TRUNCATE')[] = [];
      if (t & 4) events.push('INSERT');
      if (t & 16) events.push('UPDATE');
      if (t & 8) events.push('DELETE');
      if (t & 32) events.push('TRUNCATE');
      return {
        type: 'trigger',
        trigger: {
          database: ref.database,
          schema,
          name: ref.name,
          table: String(r.tbl),
          timing: t & 64 ? 'INSTEAD OF' : t & 2 ? 'BEFORE' : 'AFTER',
          events,
          updateColumns: (r.cols as string[]).length ? (r.cols as string[]) : undefined,
          forEach: t & 1 ? 'ROW' : 'STATEMENT',
          when: /\sWHEN \((.*)\) EXECUTE /s.exec(String(r.def))?.[1],
          body: String(r.body ?? '').replace(/^\n+|\s+$/g, ''),
          functionName: String(r.fn),
          language: String(r.lang),
        },
      };
    }
    case 'sequence': {
      const [r] = await s.rows<Row>(
        `SELECT s.data_type::text AS type, s.start_value::text AS start, s.min_value::text AS min,
                s.max_value::text AS max, s.increment_by::text AS inc, s.cache_size::text AS cache,
                s.cycle, obj_description(c.oid, 'pg_class') AS comment,
                (SELECT t.relname || '.' || a.attname FROM pg_depend d
                   JOIN pg_class t ON t.oid = d.refobjid
                   JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
                  WHERE d.objid = c.oid AND d.deptype IN ('a', 'i') AND d.classid = 'pg_class'::regclass LIMIT 1) AS owned_by
         FROM pg_sequences s
         JOIN pg_namespace n ON n.nspname = s.schemaname
         JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = s.sequencename
         WHERE s.schemaname = $1 AND s.sequencename = $2`,
        [schema, ref.name],
      );
      if (!r) notFound(ref);
      return {
        type: 'sequence',
        sequence: {
          database: ref.database,
          schema,
          name: ref.name,
          dataType: str(r.type),
          start: str(r.start),
          minValue: str(r.min),
          maxValue: str(r.max),
          increment: str(r.inc),
          cache: str(r.cache),
          cycle: Boolean(r.cycle),
          ownedBy: str(r.owned_by),
          comment: str(r.comment),
        },
      };
    }
    default:
      throw new NotSupportedError(`Definition of ${ref.type}`, 'postgres');
  }
}

export async function pgGetUser(s: PgSession, key: { name: string }): Promise<UserDef> {
  const [r] = await s.rows<Row>(
    `SELECT r.rolname, r.rolsuper, r.rolinherit, r.rolcreaterole, r.rolcreatedb, r.rolcanlogin,
            r.rolreplication, r.rolbypassrls, r.rolconnlimit, r.rolvaliduntil::text AS valid_until,
            ARRAY(SELECT g.rolname FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid
                  WHERE m.member = r.oid ORDER BY 1)::text[] AS member_of
     FROM pg_roles r WHERE r.rolname = $1`,
    [key.name],
  );
  if (!r) throw new DriverError({ message: `Role ${key.name} was not found`, code: 'NOT_FOUND' });
  return {
    name: key.name,
    login: Boolean(r.rolcanlogin),
    superuser: Boolean(r.rolsuper),
    createDb: Boolean(r.rolcreatedb),
    createRole: Boolean(r.rolcreaterole),
    inherit: Boolean(r.rolinherit),
    replication: Boolean(r.rolreplication),
    bypassRls: Boolean(r.rolbypassrls),
    connectionLimit: Number(r.rolconnlimit),
    validUntil: str(r.valid_until) === 'infinity' ? undefined : str(r.valid_until),
    memberOf: (r.member_of as string[]) ?? [],
  };
}

/** Explicit grants to a role in the session's database (owners' implicit rights are not listed). */
export async function pgListPrivileges(
  s: PgSession,
  key: { name: string },
): Promise<PrivilegeGrant[]> {
  const acl = (col: string) =>
    `(aclexplode(${col})).grantee AS grantee, (aclexplode(${col})).privilege_type AS p, (aclexplode(${col})).is_grantable AS g`;
  const [role] = await s.rows<Row>('SELECT oid FROM pg_roles WHERE rolname = $1', [key.name]);
  if (!role)
    throw new DriverError({ message: `Role ${key.name} was not found`, code: 'NOT_FOUND' });
  const oid = Number(role.oid);
  const [dbs, schemas, rels, cols, procs] = await Promise.all([
    s.rows<Row>(
      `SELECT * FROM (SELECT datname AS db, ${acl('datacl')} FROM pg_database WHERE datacl IS NOT NULL) x WHERE grantee = $1`,
      [oid],
    ),
    s.rows<Row>(
      `SELECT * FROM (SELECT nspname AS sch, ${acl('nspacl')} FROM pg_namespace WHERE nspacl IS NOT NULL) x WHERE grantee = $1`,
      [oid],
    ),
    s.rows<Row>(
      `SELECT * FROM (SELECT n.nspname AS sch, c.relname AS obj, c.relkind AS kind, ${acl('c.relacl')}
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relacl IS NOT NULL AND c.relkind IN ('r','v','m','p','f','S')) x WHERE grantee = $1`,
      [oid],
    ),
    s.rows<Row>(
      `SELECT * FROM (SELECT n.nspname AS sch, c.relname AS obj, a.attname AS col, ${acl('a.attacl')}
         FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE a.attacl IS NOT NULL AND a.attnum > 0 AND NOT a.attisdropped) x WHERE grantee = $1`,
      [oid],
    ),
    s.rows<Row>(
      `SELECT * FROM (SELECT n.nspname AS sch, p.proname AS obj, p.prokind AS kind,
              pg_get_function_identity_arguments(p.oid) AS sig, ${acl('p.proacl')}
         FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.proacl IS NOT NULL) x
       WHERE grantee = $1`,
      [oid],
    ),
  ]);
  const out: PrivilegeGrant[] = [];
  const g = (r: Row) => ({ privilege: String(r.p), grantOption: Boolean(r.g) });
  for (const r of dbs) out.push({ level: 'database', database: String(r.db), ...g(r) });
  for (const r of schemas) out.push({ level: 'schema', schema: String(r.sch), ...g(r) });
  for (const r of rels)
    out.push({
      level: r.kind === 'S' ? 'sequence' : 'table',
      schema: String(r.sch),
      object: String(r.obj),
      ...g(r),
    });
  for (const r of cols)
    out.push({
      level: 'column',
      schema: String(r.sch),
      object: String(r.obj),
      column: String(r.col),
      ...g(r),
    });
  for (const r of procs)
    out.push({
      level: 'routine',
      schema: String(r.sch),
      object: String(r.obj),
      routineKind: r.kind === 'p' ? 'procedure' : 'function',
      signature: String(r.sig),
      ...g(r),
    });
  return out;
}
