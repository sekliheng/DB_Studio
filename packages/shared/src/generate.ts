import { z } from 'zod';

/**
 * Test data generator: per-column value generators, run as a `generate` job that inserts rows
 * in batches, parent tables first so references find existing values.
 */
export const GENERATOR_KINDS = [
  // Leave the column out (identity, defaults, generated columns).
  'skip',
  'null',
  'fixed',
  'sequence',
  'integer',
  'decimal',
  'boolean',
  'date',
  'datetime',
  'time',
  'uuid',
  'firstName',
  'lastName',
  'fullName',
  'email',
  'username',
  'phone',
  'company',
  'jobTitle',
  'street',
  'city',
  'state',
  'country',
  'postalCode',
  'url',
  'ipv4',
  'color',
  'product',
  'word',
  'words',
  'sentence',
  'paragraph',
  'regex',
  'list',
  // An existing value of another table's column (foreign keys).
  'reference',
  'json',
] as const;
export type GeneratorKind = (typeof GENERATOR_KINDS)[number];

const num = z.number().finite();

export const columnGeneratorSchema = z.object({
  kind: z.enum(GENERATOR_KINDS),
  /** fixed: the value. */
  value: z.string().max(10_000).optional(),
  /** integer/decimal/sequence ranges and steps. */
  min: num.optional(),
  max: num.optional(),
  decimals: z.number().int().min(0).max(30).optional(),
  start: num.optional(),
  step: num.optional(),
  /** date/datetime range (ISO dates). */
  from: z.string().max(40).optional(),
  to: z.string().max(40).optional(),
  /** list: values to pick from (weights optional, same length). */
  values: z.array(z.string().max(10_000)).max(10_000).optional(),
  weights: z.array(z.number().min(0)).max(10_000).optional(),
  /** regex: the pattern the value matches. */
  pattern: z.string().max(1000).optional(),
  /** words/sentence/paragraph: how many. */
  count: z.number().int().min(1).max(1000).optional(),
  /** reference: the referenced table and column. */
  refSchema: z.string().max(256).optional(),
  refTable: z.string().max(256).optional(),
  refColumn: z.string().max(256).optional(),
  /** Share of NULLs, 0..1 (nullable columns). */
  nullRate: z.number().min(0).max(1).optional(),
  unique: z.boolean().optional(),
});
export type ColumnGenerator = z.infer<typeof columnGeneratorSchema>;

export const generateTableSchema = z.object({
  table: z.string().min(1).max(256),
  rows: z.number().int().min(1).max(10_000_000),
  /** Delete the table's rows first. */
  empty: z.boolean().default(false),
  columns: z.record(z.string().max(256), columnGeneratorSchema),
});
export type GenerateTable = z.infer<typeof generateTableSchema>;

export const generateSpecSchema = z.object({
  connectionId: z.uuid(),
  database: z.string().max(256).optional(),
  schema: z.string().max(256).optional(),
  tables: z.array(generateTableSchema).min(1).max(500),
  batchSize: z.number().int().min(1).max(10_000).default(500),
  /** Same seed, same data. */
  seed: z.number().int().optional(),
  continueOnError: z.boolean().default(false),
});
export type GenerateSpec = z.infer<typeof generateSpecSchema>;

export const generatePlanRequestSchema = z.object({
  database: z.string().max(256).optional(),
  schema: z.string().max(256).optional(),
  tables: z.array(z.string().min(1).max(256)).min(1).max(500),
});

export interface GeneratePlanColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  /** Why the suggestion is what it is: identity, generated, foreign key... (translation key). */
  note?: 'identity' | 'generated' | 'foreignKey' | 'primaryKey';
  generator: ColumnGenerator;
}

export interface GeneratePlanTable {
  table: string;
  columns: GeneratePlanColumn[];
  /** Tables this one references (generated first). */
  dependsOn: string[];
}

/** Suggested generators, tables in dependency order (parents first). */
export interface GeneratePlan {
  tables: GeneratePlanTable[];
}

/** Sample rows per table, as the job would insert them. */
export interface GeneratePreview {
  tables: { table: string; columns: string[]; rows: (string | number | boolean | null)[][] }[];
}
