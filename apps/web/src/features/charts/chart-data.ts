import type { CellValue, ChartConfig, ChartData, ChartType } from '@dbstudio/shared';

/** Slices drawn in a pie; the rest are added up as one. */
const MAX_SLICES = 8;

export interface Prepared {
  /** x values as text, in result order. */
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
}

/** Cell → number; big numbers and decimals arrive as strings. */
export function toNumber(v: CellValue | undefined): number | null {
  if (v === null || v === undefined || v === '' || typeof v === 'object') return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const label = (v: CellValue | undefined): string =>
  v === null || v === undefined ? 'NULL' : typeof v === 'object' ? JSON.stringify(v) : String(v);

function combine(values: (number | null)[], how: ChartConfig['aggregate']): number | null {
  const n = values.filter((v): v is number => v !== null);
  if (how === 'count') return n.length;
  if (!n.length) return null;
  const sum = () => n.reduce((a, b) => a + b, 0);
  switch (how) {
    case 'sum':
      return sum();
    case 'avg':
      return sum() / n.length;
    case 'min':
      return n.reduce((a, b) => Math.min(a, b));
    case 'max':
      return n.reduce((a, b) => Math.max(a, b));
    default:
      return n[0]!;
  }
}

/** Pick the x and value columns out of a result, combining rows with the same x when asked. */
export function prepare(data: ChartData, config: ChartConfig): Prepared {
  const index = (name?: string) => data.columns.findIndex((c) => c.name === name);
  const xi = index(config.x);
  const ys = config.y.map((name) => ({ name, i: index(name) })).filter((y) => y.i >= 0);
  if (config.aggregate === 'none')
    return {
      categories: data.rows.map((r, i) => (xi < 0 ? String(i + 1) : label(r[xi]))),
      series: ys.map((y) => ({ name: y.name, values: data.rows.map((r) => toNumber(r[y.i])) })),
    };
  const groups = new Map<string, CellValue[][]>();
  for (const r of data.rows) {
    const k = xi < 0 ? '' : label(r[xi]);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  return {
    categories: [...groups.keys()],
    series: ys.map((y) => ({
      name: y.name,
      values: [...groups.values()].map((rows) =>
        // Counting counts rows with a value, whatever its type.
        config.aggregate === 'count'
          ? rows.filter((r) => r[y.i] !== null).length
          : combine(
              rows.map((r) => toNumber(r[y.i])),
              config.aggregate,
            ),
      ),
    })),
  };
}

/** The single number of a KPI card: the first value column's first (or combined) value. */
export function kpiValue(data: ChartData, config: ChartConfig): number | null {
  return prepare(data, { ...config, x: undefined }).series[0]?.values[0] ?? null;
}

/** ECharts option for the drawn types (table and KPI are plain HTML). */
export function toOption(
  type: Exclude<ChartType, 'table' | 'kpi'>,
  data: ChartData,
  config: ChartConfig,
  otherLabel: string,
) {
  const p = prepare(data, config);
  // One series needs no legend: the chart's title or the axis names it.
  const legend =
    p.series.length > 1 || type === 'pie' ? { type: 'scroll', top: 0 } : { show: false };
  const base = { animation: false, legend };
  if (type === 'pie') {
    const values = p.series[0]?.values ?? [];
    const slices = p.categories
      .map((name, i) => ({ name, value: values[i] ?? 0 }))
      .sort((a, b) => b.value - a.value);
    const shown = slices.length > MAX_SLICES ? slices.slice(0, MAX_SLICES - 1) : slices;
    const rest = slices.slice(shown.length);
    return {
      ...base,
      tooltip: { trigger: 'item' },
      series: [
        {
          type: 'pie',
          radius: ['35%', '68%'],
          top: 24,
          padAngle: 1,
          data: rest.length
            ? [...shown, { name: otherLabel, value: rest.reduce((n, s) => n + s.value, 0) }]
            : shown,
        },
      ],
    };
  }
  const grid = {
    left: 8,
    right: 16,
    top: p.series.length > 1 ? 36 : 16,
    bottom: 8,
    containLabel: true,
  };
  if (type === 'scatter') {
    const xi = data.columns.findIndex((c) => c.name === config.x);
    return {
      ...base,
      grid,
      tooltip: { trigger: 'item' },
      xAxis: { type: 'value', scale: true, name: config.x, nameLocation: 'middle', nameGap: 26 },
      yAxis: { type: 'value', scale: true },
      series: config.y.map((name) => {
        const yi = data.columns.findIndex((c) => c.name === name);
        return {
          type: 'scatter',
          name,
          symbolSize: 8,
          data: data.rows
            .map((r) => [toNumber(r[xi]), toNumber(r[yi])])
            .filter(([a, b]) => a !== null && b !== null),
        };
      }),
    };
  }
  const category = { type: 'category', data: p.categories };
  const value = { type: 'value' };
  const flip = type === 'bar' && config.horizontal;
  return {
    ...base,
    grid,
    tooltip: { trigger: 'axis', axisPointer: { type: type === 'bar' ? 'shadow' : 'line' } },
    xAxis: flip ? value : category,
    // Horizontal bars read top to bottom in result order.
    yAxis: flip ? { ...category, inverse: true } : value,
    series: p.series.map((s) => ({
      name: s.name,
      type: type === 'bar' ? 'bar' : 'line',
      data: s.values,
      stack: config.stacked ? 'all' : undefined,
      ...(type === 'bar'
        ? {
            barMaxWidth: 40,
            itemStyle: config.stacked ? {} : { borderRadius: flip ? [0, 4, 4, 0] : [4, 4, 0, 0] },
          }
        : { showSymbol: p.categories.length < 40, symbolSize: 8, lineStyle: { width: 2 } }),
      ...(type === 'area' ? { areaStyle: { opacity: 0.2 } } : {}),
    })),
  };
}
