import { z } from 'zod';
import type { CellValue, ResultColumn } from './db.js';

/* ------------------------------------------------------------------------------------------
 * Table data viewer / editor. The browser describes what it wants (filters, sort, page, row
 * changes) as data; the driver turns that into engine SQL. No SQL is built in the browser
 * except the user's own raw WHERE text.
 * ---------------------------------------------------------------------------------------- */

export const MAX_PAGE_SIZE = 5_000;
export const DEFAULT_PAGE_SIZE = 500;

export const FILTER_OPS = [
  'eq',
  'ne',
  'lt',
  'le',
  'gt',
  'ge',
  'contains',
  'notContains',
  'startsWith',
  'endsWith',
  'in',
  'notIn',
  'between',
  'isNull',
  'isNotNull',
  'isEmpty',
  'isNotEmpty',
] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

/** Operators that take no value. */
export const UNARY_FILTER_OPS: readonly FilterOp[] = [
  'isNull',
  'isNotNull',
  'isEmpty',
  'isNotEmpty',
];

export interface FilterCondition {
  kind: 'cond';
  column: string;
  op: FilterOp;
  /** Text as typed; the database converts it to the column type. */
  value?: string;
  /** Second bound for `between`. */
  value2?: string;
  /** Values for `in` / `notIn`. */
  values?: string[];
  /** Disabled conditions stay in the builder but are not applied. */
  enabled?: boolean;
}

export interface FilterGroup {
  kind: 'group';
  op: 'and' | 'or';
  children: FilterNode[];
  enabled?: boolean;
}

export type FilterNode = FilterCondition | FilterGroup;

const name = z.string().min(1).max(256);
const text = z.string().max(100_000);

const conditionSchema = z.object({
  kind: z.literal('cond'),
  column: name,
  op: z.enum(FILTER_OPS),
  value: text.optional(),
  value2: text.optional(),
  values: z.array(text).max(1000).optional(),
  enabled: z.boolean().optional(),
});

export const filterNodeSchema: z.ZodType<FilterNode> = z.lazy(() =>
  z.union([
    conditionSchema,
    z.object({
      kind: z.literal('group'),
      op: z.enum(['and', 'or']),
      children: z.array(filterNodeSchema).max(200),
      enabled: z.boolean().optional(),
    }),
  ]),
);

export const tableTargetSchema = z.object({
  database: z.string().max(256).optional(),
  schema: z.string().max(256).optional(),
  name,
});
export type TableTarget = z.infer<typeof tableTargetSchema>;

export const sortSchema = z.object({ column: name, dir: z.enum(['asc', 'desc']) });
export type SortSpec = z.infer<typeof sortSchema>;

export const dataQuerySchema = z.object({
  table: tableTargetSchema,
  filter: filterNodeSchema.optional(),
  /** Raw SQL condition typed by the user; ANDed with `filter`. */
  where: z.string().max(20_000).optional(),
  sort: z.array(sortSchema).max(20).default([]),
  /** Columns appended to ORDER BY so pages are stable (the primary key). */
  tiebreak: z.array(name).max(32).optional(),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});
export type DataQuery = z.input<typeof dataQuerySchema>;

/** Body of the data endpoints: the query plus the editor tab's session key. */
export const dataPageRequestSchema = dataQuerySchema.extend({
  sessionKey: z.string().min(1).max(100).optional(),
});

export interface DataPage {
  columns: ResultColumn[];
  rows: CellValue[][];
  /** True when at least one more row exists after this page. */
  hasMore: boolean;
  durationMs: number;
  /** The SELECT that produced the page (shown in the status bar / info). */
  sql: string;
}

export const dataCountRequestSchema = dataQuerySchema
  .pick({ table: true, filter: true, where: true })
  .extend({ sessionKey: z.string().min(1).max(100).optional() });

/* ---------- row changes ---------- */

/** A value to write. `{ $default: true }` writes the column default. */
export type WriteValue = CellValue | { $default: true };

const cellValueSchema: z.ZodType<WriteValue> = z.union([
  z.null(),
  z.string(),
  z.number(),
  z.boolean(),
  z.object({ $binary: z.string() }).strict(),
  z.object({ $default: z.literal(true) }).strict(),
  z.array(z.unknown()),
  z.record(z.string(), z.unknown()),
]) as z.ZodType<WriteValue>;

const valuesSchema = z.record(name, cellValueSchema);

export const rowChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('insert'), values: valuesSchema }),
  /** `key` identifies the row by its primary (or unique) key values as loaded. */
  z.object({ kind: z.literal('update'), key: valuesSchema, values: valuesSchema }),
  z.object({ kind: z.literal('delete'), key: valuesSchema }),
]);
export type RowChange = z.infer<typeof rowChangeSchema>;

export const applyChangesSchema = z.object({
  table: tableTargetSchema,
  changes: z.array(rowChangeSchema).min(1).max(10_000),
  sessionKey: z.string().min(1).max(100).optional(),
  /** true: only build the statements (SQL Preview / Copy as). */
  preview: z.boolean().default(false),
  /** Required to apply deletes, or any change on a production connection. */
  confirmed: z.boolean().default(false),
});
export type ApplyChangesRequest = z.input<typeof applyChangesSchema>;

export interface ApplyChangesResult {
  statements: string[];
  /** Rows affected per statement (apply only). */
  affected?: number[];
  durationMs?: number;
}
