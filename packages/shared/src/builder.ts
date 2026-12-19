import { z } from 'zod';

/* ------------------------------------------------------------------------------------------
 * Visual query builder. The builder edits a `BuilderQuery`; the connection's driver renders it
 * as SQL (quoting, LIMIT syntax), and sql-tools parses simple SELECTs back into one.
 * ---------------------------------------------------------------------------------------- */

const id = z.string().min(1).max(64);
const ident = z.string().min(1).max(256);
const expr = z.string().max(4000);

export const builderTableSchema = z.object({
  id,
  schema: z.string().max(256).optional(),
  database: z.string().max(256).optional(),
  name: ident,
  /** Defaults to the table name; required when a table appears twice. */
  alias: z.string().max(128).optional(),
  x: z.number().default(0),
  y: z.number().default(0),
});
export type BuilderTable = z.infer<typeof builderTableSchema>;

export const JOIN_TYPES = ['inner', 'left', 'right', 'full'] as const;
export type JoinType = (typeof JOIN_TYPES)[number];

/** A join between two builder tables on one or more column pairs. */
export const builderJoinSchema = z.object({
  id,
  type: z.enum(JOIN_TYPES),
  left: id,
  right: id,
  on: z
    .array(z.object({ left: ident, right: ident }))
    .min(1)
    .max(32),
});
export type BuilderJoin = z.infer<typeof builderJoinSchema>;

export const AGGREGATES = ['count', 'sum', 'avg', 'min', 'max', 'countDistinct'] as const;
export type Aggregate = (typeof AGGREGATES)[number];

/** A column reference (`table` + `column`) or a free expression. */
export const builderColumnSchema = z.object({
  table: id.optional(),
  column: z.string().max(256).optional(),
  expression: expr.optional(),
  alias: z.string().max(128).optional(),
  aggregate: z.enum(AGGREGATES).optional(),
});
export type BuilderColumn = z.infer<typeof builderColumnSchema>;

export const CONDITION_OPS = [
  '=',
  '<>',
  '<',
  '<=',
  '>',
  '>=',
  'LIKE',
  'NOT LIKE',
  'IN',
  'IS NULL',
  'IS NOT NULL',
] as const;
export type ConditionOp = (typeof CONDITION_OPS)[number];

/**
 * One condition: `left op right`, where `left` is a column or expression and `right` is SQL as
 * typed (a literal, a list for IN, or another column). Conditions join with their `connector`.
 */
export const builderConditionSchema = z.object({
  left: builderColumnSchema,
  op: z.enum(CONDITION_OPS),
  right: expr.default(''),
  connector: z.enum(['AND', 'OR']).default('AND'),
});
export type BuilderCondition = z.infer<typeof builderConditionSchema>;

export const builderQuerySchema = z.object({
  distinct: z.boolean().default(false),
  tables: z.array(builderTableSchema).max(64),
  joins: z.array(builderJoinSchema).max(64).default([]),
  /** Empty: every column (`*`). */
  columns: z.array(builderColumnSchema).max(1000).default([]),
  where: z.array(builderConditionSchema).max(200).default([]),
  groupBy: z.array(builderColumnSchema).max(200).default([]),
  having: z.array(builderConditionSchema).max(200).default([]),
  orderBy: z
    .array(builderColumnSchema.extend({ dir: z.enum(['asc', 'desc']).default('asc') }))
    .max(200)
    .default([]),
  limit: z.number().int().min(1).max(10_000_000).optional(),
});
export type BuilderQuery = z.infer<typeof builderQuerySchema>;
export type BuilderQueryInput = z.input<typeof builderQuerySchema>;

export const emptyBuilderQuery = (): BuilderQuery => ({
  distinct: false,
  tables: [],
  joins: [],
  columns: [],
  where: [],
  groupBy: [],
  having: [],
  orderBy: [],
});

export const builderSqlSchema = z.object({ query: builderQuerySchema });
