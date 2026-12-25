import { init, use } from 'echarts/core';
import { BarChart } from 'echarts/charts';
import { GridComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { Fixture } from '../core/openapi';

use([BarChart, GridComponent, CanvasRenderer]);

export function createPlot(target: HTMLDivElement, rows: Fixture[]) {
  const plot = init(target);
  plot.setOption({
    animation: false,
    grid: { top: 24, left: 14, right: 42, bottom: 16, containLabel: true },
    xAxis: { type: 'value', axisLabel: { color: '#ADBFCE' }, splitLine: { lineStyle: { color: '#294258' } } },
    yAxis: { type: 'category', data: rows.map((row) => row.id), axisLabel: { color: '#EDF5FA' } },
    series: [{ type: 'bar', barMaxWidth: 32, itemStyle: { color: '#8EBCFF' },
      label: { show: true, position: 'right', color: '#EDF5FA' }, data: rows.map((row) => row.staff_minutes) }],
  });
  return plot;
}
