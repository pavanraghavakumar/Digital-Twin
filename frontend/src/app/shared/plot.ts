import { graphic, init, use, type ECElementEvent } from 'echarts/core';
import { CustomChart, type CustomSeriesOption } from 'echarts/charts';
import { GridComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { Fixture } from '../core/openapi';

use([CustomChart, GridComponent, CanvasRenderer]);

// Oblique projection in canvas pixels. The front face keeps the exact axis length.
// Cap the extrusion on short bars so depth never overwhelms the measured amount.
export function projectBar(start: number, end: number, centre: number, band: number) {
  if (end <= start) return null;
  const height = Math.min(34, band * 0.54);
  const depth = Math.min(14, height * 0.48, (end - start) * 0.3);
  const rise = depth * 0.56;
  const top = centre - (height - rise) / 2;
  const bottom = top + height;
  const far = end + depth;
  return {
    front: [[start, top], [end, top], [end, bottom], [start, bottom]],
    upper: [[start, top], [start + depth, top - rise], [far, top - rise], [end, top]],
    side: [[end, top], [far, top - rise], [far, bottom - rise], [end, bottom]],
    far,
  };
}

// Keep tiny and zero-valued records selectable without padding their plotted amount.
export function inspectionBand(start: number, centre: number, band: number, width: number) {
  const height = Math.max(0, Math.min(58, Math.abs(band) - 4));
  return { x: start, y: centre - height / 2, width: Math.max(0, width - start - 10), height, r: 6 };
}

function prisms(values: number[], fontFamily: string, ink: string, active: number): CustomSeriesOption {
  const front = new graphic.LinearGradient(0, 0, 1, 0, [
    { offset: 0, color: '#104b85' }, { offset: 1, color: '#007f8b' },
  ]);
  const upper = new graphic.LinearGradient(0, 0, 1, 0, [
    { offset: 0, color: '#4284c1' }, { offset: 1, color: '#2cb4b5' },
  ]);
  return {
    type: 'custom', coordinateSystem: 'cartesian2d', clip: false,
    encode: { x: 0, y: 1 }, data: values.map((value, index) => [value, index]),
    renderItem: (_, api) => {
      const value = Number(api.value(0));
      const index = Number(api.value(1));
      const start = api.coord([0, index])[0]!;
      const [end, centre] = api.coord([value, index]);
      const size = api.size?.([0, 1]);
      const band = Array.isArray(size) ? size[1] : undefined;
      if (end == null || centre == null || band == null) return;
      const bar = projectBar(start, end, centre, Math.abs(band));
      const selected = index === active;
      const target = {
        type: 'rect' as const,
        shape: inspectionBand(start, centre, band, api.getWidth()),
        style: {
          fill: selected ? 'rgba(31,131,215,0.08)' : 'transparent',
          stroke: selected ? '#2678b6' : 'transparent', lineWidth: 1.5,
        },
      };
      const label = {
        type: 'text' as const,
        style: {
          x: (bar?.far ?? start) + 8, y: centre, text: String(value), fill: selected ? '#075c9d' : ink,
          fontFamily, fontSize: 14, fontWeight: 600 as const, verticalAlign: 'middle' as const,
        },
      };
      if (!bar) return { type: 'group', emphasisDisabled: true, children: [target, label] };
      return {
        type: 'group', emphasisDisabled: true,
        children: [
          target,
          { type: 'polygon', shape: { points: bar.upper }, style: { fill: upper } },
          { type: 'polygon', shape: { points: bar.side }, style: { fill: '#064766' } },
          { type: 'polygon', shape: { points: bar.front }, style: { fill: front } },
          label,
        ],
      };
    },
  };
}

export type MeasuredFixture = Fixture & { staff_minutes: number };

export function createPlot(target: HTMLDivElement, rows: MeasuredFixture[],
  initial: string | undefined, inspect: (row: MeasuredFixture) => void) {
  const style = getComputedStyle(target);
  const token = (name: string) => style.getPropertyValue(name).trim();
  const ink = token('--ink');
  const values = rows.map(row => row.staff_minutes);
  const plot = init(target);
  let active = rows.findIndex(row => row.id === initial);
  const series = () => [prisms(values, style.fontFamily, ink, active)];
  const pick = (event: ECElementEvent) => {
    if (event.componentType !== 'series' || plot.isDisposed()) return;
    const row = rows[event.dataIndex];
    if (row) inspect(row);
  };
  try {
    plot.setOption({
      animation: false,
      textStyle: { fontFamily: style.fontFamily },
      grid: { top: 10, left: 18, right: 62, bottom: 14, outerBoundsMode: 'same', outerBoundsContain: 'axisLabel' },
      xAxis: {
        type: 'value', min: 0, minInterval: 1, splitNumber: 4, max: values.every(v => v === 0) ? 1 : undefined,
        axisLabel: { color: token('--muted'), hideOverlap: true },
        splitLine: { lineStyle: { color: token('--line'), type: 'dashed' } },
      },
      yAxis: {
        type: 'category', data: rows.map(row => row.id), inverse: true,
        axisTick: { show: false }, axisLine: { lineStyle: { color: token('--control') } },
        axisLabel: { color: ink, fontSize: 13, fontWeight: 600, interval: 0, margin: 12 },
      },
      series: series(),
    });
    // ZRender normalises taps into click events on the same series as mouse hits.
    plot.on('mouseover', pick);
    plot.on('click', pick);
    return {
      resize() { plot.resize(); },
      select(id: string | undefined) {
        const next = rows.findIndex(row => row.id === id);
        if (next === active || plot.isDisposed()) return;
        active = next;
        plot.setOption({ series: series() });
      },
      dispose() {
        plot.off('mouseover', pick);
        plot.off('click', pick);
        plot.dispose();
      },
    };
  } catch (error) {
    plot.dispose();
    throw error;
  }
}
