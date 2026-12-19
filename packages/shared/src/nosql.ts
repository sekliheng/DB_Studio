import { z } from 'zod';

/* ------------------------------------------------------------------------------------------
 * MongoDB. Documents, filters and pipelines are Extended JSON (see mongo-text.ts).
 * ---------------------------------------------------------------------------------------- */

const name = z.string().min(1).max(256);
const ejson = z.record(z.string(), z.unknown());

export const mongoRefSchema = z.object({ database: name, collection: name });
export type MongoRef = z.infer<typeof mongoRefSchema>;

export const mongoFindSchema = mongoRefSchema.extend({
  filter: ejson.default({}),
  projection: ejson.optional(),
  sort: ejson.optional(),
  skip: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(1000).default(50),
});
export type MongoFind = z.infer<typeof mongoFindSchema>;

export const mongoAggregateSchema = mongoRefSchema.extend({
  pipeline: z.array(ejson).max(100),
  limit: z.number().int().min(1).max(1000).default(100),
  /** Required when the pipeline writes ($out, $merge). */
  confirm: z.boolean().optional(),
});
export type MongoAggregate = z.infer<typeof mongoAggregateSchema>;

export interface MongoDoc {
  /** The `_id` as canonical Extended JSON text; absent for aggregation results. */
  id?: string;
  doc: Record<string, unknown>;
}
export interface MongoDocs {
  docs: MongoDoc[];
  /** More documents exist past the limit (or past the response size cap). */
  hasMore: boolean;
  durationMs: number;
}

export const mongoChangeSchema = z.discriminatedUnion('kind', [
  mongoRefSchema.extend({ kind: z.literal('insert'), docs: z.array(ejson).min(1).max(1000) }),
  mongoRefSchema.extend({
    kind: z.literal('update'),
    id: z.string().min(1).max(10_000),
    /** The document as it was read: a different current document is a conflict. */
    before: ejson,
    after: ejson,
  }),
  mongoRefSchema.extend({
    kind: z.literal('delete'),
    ids: z.array(z.string().min(1).max(10_000)).min(1).max(1000),
  }),
  mongoRefSchema.extend({
    kind: z.literal('createIndex'),
    keys: ejson,
    options: z.object({
      name: name.optional(),
      unique: z.boolean().optional(),
      sparse: z.boolean().optional(),
      expireAfterSeconds: z.number().int().min(0).optional(),
      partialFilterExpression: ejson.optional(),
    }),
  }),
  mongoRefSchema.extend({ kind: z.literal('dropIndex'), name }),
  mongoRefSchema.extend({ kind: z.literal('createCollection') }),
  mongoRefSchema.extend({ kind: z.literal('dropCollection') }),
]);
export type MongoChange = z.infer<typeof mongoChangeSchema>;

export interface MongoIndex {
  name: string;
  keys: Record<string, unknown>;
  unique: boolean;
  sparse: boolean;
  expireAfterSeconds?: number;
  partialFilterExpression?: Record<string, unknown>;
  sizeBytes?: number;
  /** Uses since the server started. */
  accesses?: number;
}

export interface MongoFieldStats {
  /** Dotted path; `[]` marks array elements. */
  path: string;
  /** Documents that have the field. */
  count: number;
  types: { type: string; count: number }[];
  examples: string[];
}
export interface MongoAnalysis {
  sampled: number;
  fields: MongoFieldStats[];
}

export const MONGO_FILE_FORMATS = ['json', 'ndjson', 'csv'] as const;
export type MongoFileFormat = (typeof MONGO_FILE_FORMATS)[number];

/** json: one array; ndjson: a document per line; csv: a column per top-level field. */
export const mongoExportSpecSchema = mongoRefSchema.extend({
  connectionId: z.uuid(),
  filter: ejson.default({}),
  sort: ejson.optional(),
  format: z.enum(MONGO_FILE_FORMATS),
  /** Spell out every type ({"$numberInt":"5"}) so an import restores it exactly. */
  canonical: z.boolean().default(false),
  fileName: name.optional(),
});
export type MongoExportSpec = z.infer<typeof mongoExportSpecSchema>;

export const mongoImportSpecSchema = mongoRefSchema.extend({
  connectionId: z.uuid(),
  fileId: z.uuid(),
  format: z.enum(MONGO_FILE_FORMATS),
});
export type MongoImportSpec = z.infer<typeof mongoImportSpecSchema>;

export const mongoAnalyzeSchema = mongoRefSchema.extend({
  sample: z.number().int().min(1).max(10_000).default(1000),
});

/* ------------------------------------------------------------------------------------------
 * Redis
 * ---------------------------------------------------------------------------------------- */

/** Text, or base64 for bytes that are not valid UTF-8. */
export const redisTextSchema = z.union([
  z.string().max(10_000_000),
  z.object({ b64: z.base64().max(14_000_000) }),
]);
export type RedisText = z.infer<typeof redisTextSchema>;

export const REDIS_TYPES = ['string', 'hash', 'list', 'set', 'zset', 'stream', 'json'] as const;
export type RedisType = (typeof REDIS_TYPES)[number];

const db = z.string().regex(/^db\d{1,5}$/);

export const redisScanSchema = z.object({
  database: db,
  cursor: z.string().regex(/^\d+$/).default('0'),
  match: z.string().max(1000).default('*'),
  type: z.enum(REDIS_TYPES).optional(),
  count: z.number().int().min(10).max(1000).default(200),
});
export type RedisScan = z.infer<typeof redisScanSchema>;

export interface RedisKeyInfo {
  key: RedisText;
  type: string;
  /** Seconds to live; -1 means no expiry. */
  ttl: number;
}
export interface RedisScanResult {
  /** '0' when the scan is complete. */
  cursor: string;
  keys: RedisKeyInfo[];
}

export const redisGetSchema = z.object({
  database: db,
  key: redisTextSchema,
  /** List/zset offset, hash/set scan cursor, or stream id to continue after. */
  from: z.string().max(100).default('0'),
  count: z.number().int().min(1).max(1000).default(200),
});
export type RedisGet = z.infer<typeof redisGetSchema>;

export interface RedisKeyValue extends RedisKeyInfo {
  length: number;
  memoryBytes?: number;
  encoding?: string;
  /** string and JSON keys. */
  value?: RedisText;
  /** hash: [field, value]; list: [index, value]; set: [member]; zset: [member, score]. */
  rows?: RedisText[][];
  entries?: { id: string; fields: [RedisText, RedisText][] }[];
  /** Pass as `from` to read the next page; absent on the last one. */
  next?: string;
  /** The string is longer than what is returned here. */
  truncated?: boolean;
}

const keyed = z.object({ key: redisTextSchema });
const score = z.string().regex(/^([+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?|[+-]?inf)$/i);
export const redisChangeSchema = z.discriminatedUnion('kind', [
  keyed.extend({ kind: z.literal('set'), value: redisTextSchema }),
  keyed.extend({ kind: z.literal('jsonSet'), value: z.string().min(1).max(10_000_000) }),
  keyed.extend({
    kind: z.literal('hashSet'),
    field: redisTextSchema,
    value: redisTextSchema,
    /** Rename: the field this replaces. */
    oldField: redisTextSchema.optional(),
  }),
  keyed.extend({ kind: z.literal('hashDelete'), fields: z.array(redisTextSchema).min(1) }),
  keyed.extend({
    kind: z.literal('listSet'),
    index: z.number().int().min(0),
    value: redisTextSchema,
    /** The item as it was read: a different current item is a conflict. */
    expect: redisTextSchema.optional(),
  }),
  keyed.extend({
    kind: z.literal('listPush'),
    end: z.enum(['head', 'tail']),
    value: redisTextSchema,
  }),
  keyed.extend({
    kind: z.literal('listRemove'),
    index: z.number().int().min(0),
    expect: redisTextSchema.optional(),
  }),
  keyed.extend({ kind: z.literal('setAdd'), member: redisTextSchema }),
  keyed.extend({ kind: z.literal('setRemove'), members: z.array(redisTextSchema).min(1) }),
  keyed.extend({ kind: z.literal('zsetAdd'), member: redisTextSchema, score }),
  keyed.extend({ kind: z.literal('zsetRemove'), members: z.array(redisTextSchema).min(1) }),
  keyed.extend({
    kind: z.literal('streamAdd'),
    fields: z.array(z.tuple([redisTextSchema, redisTextSchema])).min(1),
  }),
  keyed.extend({ kind: z.literal('streamDelete'), ids: z.array(z.string().max(50)).min(1) }),
  keyed.extend({
    kind: z.literal('expire'),
    /** null removes the expiry. */
    seconds: z.number().int().min(1).max(3_155_760_000).nullable(),
  }),
  keyed.extend({ kind: z.literal('rename'), to: redisTextSchema }),
  z.object({ kind: z.literal('delete'), keys: z.array(redisTextSchema).min(1).max(1000) }),
]);
export type RedisChange = z.infer<typeof redisChangeSchema>;

export const redisCommandSchema = z.object({
  database: db,
  command: z.string().trim().min(1).max(1_000_000),
  confirm: z.boolean().optional(),
});
/** A console reply, as printed. */
export interface RedisReply {
  text: string;
  error?: boolean;
  durationMs: number;
}

/** Wrapper of every NoSQL change: without `execute` only the statements come back. */
export const nosqlChangeOptions = {
  execute: z.boolean().default(false),
  confirm: z.boolean().optional(),
};
export interface NosqlChangeResult {
  statements: string[];
  destructive: boolean;
  executed: boolean;
  affected?: number;
}
