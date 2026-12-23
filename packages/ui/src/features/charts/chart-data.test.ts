import { describe, expect, it } from 'vitest';
import type { ChartConfig, ChartData } from '@dbstudio/shared';
import { kpiValue, prepare, toOption } from './chart-data';

const col = (name: string) =>
  ({ name, dataType: 'x', family: 'string' }) as ChartData['columns'][0];
const data: ChartData = {
  columns: [col('city'), col('total'), col('qty')],
  rows: [
    ['a', '10.5', 1],
    ['b', '4', null],
    ['a', '2', 3],
  ],
  truncated: false,
};
const cfg = (c: Partial<ChartConfig>): ChartConfig => ({
  y: ['total'],
  x: 'city',
  aggregate: 'none',
  stacked: false,
  horizontal: false,
  ...c,
});

describe('chart data', () => {
  it('reads numbers from strings and keeps NULL as a gap', () => {
    expect(prepare(data, cfg({ y: ['total', 'qty'] }))).toEqual({
      categories: ['a', 'b', 'a'],
      series: [
        { name: 'total', values: [10.5, 4, 2] },
        { name: 'qty', values: [1, null, 3] },
      ],
    });
  });
  it('combines rows with the same x', () => {
    expect(prepare(data, cfg({ aggregate: 'sum' })).series[0]!.values).toEqual([12.5, 4]);
    expect(prepare(data, cfg({ aggregate: 'count', y: ['qty'] })).series[0]!.values).toEqual([
      2, 0,
    ]);
  });
  it('gives a KPI the first or combined value', () => {
    expect(kpiValue(data, cfg({}))).toBe(10.5);
    expect(kpiValue(data, cfg({ aggregate: 'max' }))).toBe(10.5);
    expect(kpiValue({ ...data, rows: [] }, cfg({}))).toBeNull();
  });
  it('folds small pie slices into one', () => {
    const many = { ...data, rows: Array.from({ length: 12 }, (_, i) => [`c${i}`, i + 1, 0]) };
    const o = toOption('pie', many, cfg({}), 'Other') as {
      series: { data: { name: string; value: number }[] }[];
    };
    expect(o.series[0]!.data).toHaveLength(8);
    expect(o.series[0]!.data.at(-1)).toEqual({ name: 'Other', value: 15 });
  });
});
