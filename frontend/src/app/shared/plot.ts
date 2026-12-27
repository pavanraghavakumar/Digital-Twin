import { init, use } from 'echarts/core';
import { BarChart } from 'echarts/charts';
import { GridComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { Fixture } from '../core/openapi';

use([BarChart, GridComponent, CanvasRenderer]);

export function createPlot(target: HTMLDivElement, rows: Fixture[]) {
  const plot = init(target);
  const style = getComputedStyle(target);
  const token = (name: string) => style.getPropertyValue(name).trim();
  plot.setOption({
    animation: false,
    textStyle: { fontFamily: style.fontFamily },
    grid: { top: 24, left: 14, right: 42, bottom: 16, containLabel: true },
    xAxis: { type: 'value', axisLabel: { color: token('--muted') }, splitLine: { lineStyle: { color: token('--line') } } },
    yAxis: { type: 'category', data: rows.map((row) => row.id), axisLabel: { color: token('--ink') } },
    series: [{ type: 'bar', barMaxWidth: 32, itemStyle: { color: token('--aqua') },
      label: { show: true, position: 'right', color: token('--ink') }, data: rows.map((row) => row.staff_minutes) }],
  });
  return plot;
}
