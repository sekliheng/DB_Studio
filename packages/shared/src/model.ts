import { z } from 'zod';
import type { ItemSharing } from './collab.js';
import { engineSchema, type Engine } from './engines.js';
import { jobEndpointSchema, syncObjectRefSchema } from './sync.js';

/* ------------------------------------------------------------------------------------------
 * Data models (ER diagrams). A model is a document of entities, relationships, notes and
 * layers for one target engine, stored in the app DB. Entities convert to and from
 * `TableStructure` (sql-tools `model.ts`), so forward engineering and comparing a model with a
 * database reuse the table designer's DDL and the structure-sync engine.
 * ---------------------------------------------------------------------------------------- */

const id = z.string().min(1).max(64);
const name = z.string().min(1).max(256);
const optText = z.string().max(4000).optional();
/**
 * Engine details the model does not edit (collation, unsigned, identity kind, index order, table
 * options, checks…), kept from reverse engineering so DDL and comparisons round-trip.
 */
const native = z.record(z.string(), z.unknown()).optional();
const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .optional();

export const modelColumnSchema = z.object({
  id,
  name,
  /** Name shown in the logical view (defaults to `name`). */
  logicalName: z.string().max(256).optional(),
  dataType: z.string().min(1).max(128),
  length: z.number().int().optional(),
  precision: z.number().int().optional(),
  scale: z.number().int().optional(),
  nullable: z.boolean(),
  defaultValue: z.string().max(4000).optional(),
  autoIncrement: z.boolean().optional(),
  primaryKey: z.boolean().optional(),
  unique: z.boolean().optional(),
  comment: optText,
  native,
});
export type ModelColumn = z.infer<typeof modelColumnSchema>;

export const modelIndexSchema = z.object({
  id,
  name,
  columns: z.array(id).min(1).max(64),
  unique: z.boolean().optional(),
  native,
});
export type ModelIndex = z.infer<typeof modelIndexSchema>;

export const modelEntitySchema = z.object({
  id,
  name,
  logicalName: z.string().max(256).optional(),
  comment: optText,
  columns: z.array(modelColumnSchema).max(4096),
  indexes: z.array(modelIndexSchema).max(256).default([]),
  x: z.number(),
  y: z.number(),
  color,
  layerId: id.optional(),
  native,
});
export type ModelEntity = z.infer<typeof modelEntitySchema>;
export type ModelEntityInput = z.input<typeof modelEntitySchema>;

export const CARDINALITIES = ['1:1', '1:N', 'N:M'] as const;
export type Cardinality = (typeof CARDINALITIES)[number];

const fkAction = z.enum(['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT']);

/**
 * `from` is the child (holds the foreign key columns), `to` the parent. N:M relationships have
 * no columns: forward engineering adds a junction table.
 */
export const modelRelationshipSchema = z.object({
  id,
  name: z.string().max(256).optional(),
  from: id,
  to: id,
  cardinality: z.enum(CARDINALITIES),
  columns: z.array(z.object({ from: id, to: id })).max(64),
  onDelete: fkAction.optional(),
  onUpdate: fkAction.optional(),
});
export type ModelRelationship = z.infer<typeof modelRelationshipSchema>;

export const modelNoteSchema = z.object({
  id,
  text: z.string().max(10_000),
  x: z.number(),
  y: z.number(),
  width: z.number().min(80).max(2000).optional(),
  color,
  layerId: id.optional(),
});
export type ModelNote = z.infer<typeof modelNoteSchema>;

export const modelLayerSchema = z.object({ id, name, color, visible: z.boolean() });
export type ModelLayer = z.infer<typeof modelLayerSchema>;

export const modelDocumentSchema = z.object({
  version: z.literal(1),
  /** Engine whose types and DDL the model uses. */
  engine: engineSchema,
  /** Schema (or database) the forward-engineered DDL targets; unqualified when empty. */
  schema: z.string().max(256).optional(),
  entities: z.array(modelEntitySchema).max(2000),
  relationships: z.array(modelRelationshipSchema).max(10_000),
  notes: z.array(modelNoteSchema).max(1000).default([]),
  layers: z.array(modelLayerSchema).max(64).default([]),
});
export type ModelDocument = z.infer<typeof modelDocumentSchema>;
export type ModelDocumentInput = z.input<typeof modelDocumentSchema>;

export const emptyModel = (engine: Engine): ModelDocument => ({
  version: 1,
  engine,
  entities: [],
  relationships: [],
  notes: [],
  layers: [],
});

export interface ModelSummary extends ItemSharing {
  id: string;
  name: string;
  engine: Engine;
  entities: number;
  createdAt: string;
  updatedAt: string;
}

export interface ModelDetail extends ModelSummary {
  document: ModelDocument;
}

export const saveModelSchema = z.object({
  name: z.string().min(1).max(200),
  document: modelDocumentSchema,
});
export type SaveModelInput = z.input<typeof saveModelSchema>;

export const reverseEngineerSchema = z.object({
  source: jobEndpointSchema,
  /** Tables to include; all when omitted. */
  tables: z.array(name).max(2000).optional(),
});
export type ReverseEngineerInput = z.input<typeof reverseEngineerSchema>;

export const convertModelSchema = z.object({
  document: modelDocumentSchema,
  engine: engineSchema,
});

/** Compare a saved model with a database: the model is the source. */
export const modelCompareSchema = z.object({ target: jobEndpointSchema });

export const modelSyncSpecSchema = z.object({
  modelId: z.uuid(),
  target: jobEndpointSchema,
  items: z.array(syncObjectRefSchema).min(1).max(10_000),
  continueOnError: z.boolean().default(false),
});
export type ModelSyncSpec = z.infer<typeof modelSyncSpecSchema>;
export type ModelSyncSpecInput = z.input<typeof modelSyncSpecSchema>;

export const modelDdlSchema = z.object({ document: modelDocumentSchema });

export interface ModelDdlResult {
  statements: string[];
  warnings: string[];
}
