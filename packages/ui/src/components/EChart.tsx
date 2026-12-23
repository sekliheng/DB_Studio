import { useEffect, useRef } from 'react';
import { use as registerCharts, init, type ECharts, type EChartsCoreOption } from 'echarts/core';
import { BarChart, LineChart, PieChart, ScatterChart } from 'echarts/charts';
import {
  DatasetComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { resolveDark, useSettings } from '@/stores/settings';
import { cn } from '@/lib/utils';
import { brand } from '@/lib/brand';

registerCharts([
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  DatasetComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
]);

/** Categorical colours in fixed order, checked for colour-blind separation per theme. */
const PALETTE = brand.chartPalette;

export interface EChartProps {
  option: EChartsCoreOption;
  className?: string;
  /** Accessible name; the chart canvas itself is not readable by screen readers. */
  label: string;
}

/** ECharts on a canvas that follows the app theme and its container's size. */
export function EChart({ option, className, label }: EChartProps) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts | null>(null);
  const dark = resolveDark(useSettings((s) => s.theme));

  useEffect(() => {
    const c = init(el.current!, dark ? 'dark' : undefined, { renderer: 'canvas' });
    chart.current = c;
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el.current!);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, [dark]);

  useEffect(() => {
    // Transparent so the panel colour shows through in both themes.
    chart.current?.setOption(
      { backgroundColor: 'transparent', color: PALETTE[dark ? 'dark' : 'light'], ...option },
      { notMerge: true },
    );
  }, [option, dark]);

  return <div ref={el} role="img" aria-label={label} className={cn('min-h-0', className)} />;
}
