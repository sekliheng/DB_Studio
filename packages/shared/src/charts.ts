import { z } from 'zod';
import type { ItemSharing } from './collab.js';
import type { CellValue, ResultColumn } from './db.js';

/**
 * Charts draw the result of one SELECT; dashboards place charts on a grid and fill `:name`
 * placeholders in their SQL from shared filters.
 */
export const CHART_TYPES = ['bar', 'line', 'area', 'pie', 'scatter', 'table', 'kpi'] as const;
export type ChartType = (typeof CHART_TYPES)[number];

/** Rows read for one chart; more are cut off and the chart says so. */
export const CHART_MAX_ROWS = 10_000;

export const CHART_AGGREGATES = ['none', 'sum', 'avg', 'min', 'max', 'count'] as const;
export type ChartAggregate = (typeof CHART_AGGREGATES)[number];

const column = z.string().max(256);

export const chartConfigSchema = z.object({
  /** Category / time column. */
  x: column.optional(),
  /** Value columns, one series each. */
  y: z.array(column).max(8).default([]),
  /** Combine rows that share an x value. */
  aggregate: z.enum(CHART_AGGREGATES).default('none'),
  stacked: z.boolean().default(false),
  horizontal: z.boolean().default(false),
});
export type ChartConfig = z.infer<typeof chartConfigSchema>;

const target = {
  connectionId: z.uuid(),
  database: z.string().max(256).optional(),
  schema: z.string().max(256).optional(),
  sql: z.string().min(1).max(100_000),
};

export const saveChartSchema = z.object({
  name: z.string().trim().min(1).max(200),
  ...target,
  type: z.enum(CHART_TYPES),
  config: chartConfigSchema,
});
export type SaveChart = z.infer<typeof saveChartSchema>;

export interface Chart extends SaveChart, ItemSharing {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export const chartDataSchema = z.object({
  ...target,
  /** Values of `:name` placeholders; missing or null ones become NULL. */
  params: z.record(z.string().max(128), z.string().max(4000).nullable()).default({}),
});
export type ChartDataRequest = z.input<typeof chartDataSchema>;

export interface ChartData {
  columns: ResultColumn[];
  rows: CellValue[][];
  truncated: boolean;
}

export const DASHBOARD_COLS = 12;

export const dashboardItemSchema = z.object({
  id: z.string().min(1).max(64),
  chartId: z.uuid(),
  x: z
    .number()
    .int()
    .min(0)
    .max(DASHBOARD_COLS - 1),
  y: z.number().int().min(0).max(10_000),
  w: z.number().int().min(1).max(DASHBOARD_COLS),
  h: z.number().int().min(1).max(50),
});
export type DashboardItem = z.infer<typeof dashboardItemSchema>;

export const dashboardFilterSchema = z.object({
  /** The `:name` placeholder it fills. */
  name: z
    .string()
    .regex(/^[A-Za-z_]\w*$/)
    .max(128),
  label: z.string().max(200).optional(),
  /** Saved value; empty means NULL. */
  value: z.string().max(4000).default(''),
});
export type DashboardFilter = z.infer<typeof dashboardFilterSchema>;

export const saveDashboardSchema = z.object({
  name: z.string().trim().min(1).max(200),
  items: z.array(dashboardItemSchema).max(60).default([]),
  filters: z.array(dashboardFilterSchema).max(20).default([]),
  refreshSeconds: z.number().int().min(5).max(86_400).nullable().default(null),
});
export type SaveDashboard = z.infer<typeof saveDashboardSchema>;

export interface Dashboard extends SaveDashboard, ItemSharing {
  id: string;
  createdAt: string;
  updatedAt: string;
}
