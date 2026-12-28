import { describe, expect, it } from 'vitest';
import { inspectionBand, projectBar } from './plot';

describe('Staff effort projection', () => {
  it('keeps the front face on the measured axis positions and joins the visible faces', () => {
    const bar = projectBar(32, 110, 48, 60)!;
    expect(bar.front.map(point => point[0])).toEqual([32, 110, 110, 32]);
    expect(bar.upper[0]).toEqual(bar.front[0]);
    expect(bar.side[0]).toEqual(bar.front[1]);
    expect(bar.upper[2]).toEqual(bar.side[1]);
    expect(bar.side[3]).toEqual(bar.front[2]);
    expect(bar.far).toBeGreaterThan(110);
  });

  it('fits each projected silhouette inside its own band at every tested density', () => {
    for (const band of [12, 24, 48, 100]) {
      const bar = projectBar(12, 255, 70, band)!;
      const ys = [...bar.upper, ...bar.side, ...bar.front].map(point => point[1]!);
      expect(Math.min(...ys)).toBeGreaterThan(70 - band / 2);
      expect(Math.max(...ys)).toBeLessThan(70 + band / 2);
      expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(70);
    }
  });

  it('draws no prism for zero minutes and limits depth for tiny values', () => {
    expect(projectBar(25, 25, 40, 72)).toBeNull();
    expect(projectBar(25, 26, 40, 72)!.far).toBeCloseTo(26.3);
  });

  it('provides full-width, separate hit targets for zero and known values', () => {
    const first = inspectionBand(48, 72, -48, 320);
    const second = inspectionBand(48, 120, -48, 320);
    expect(first.height).toBeGreaterThanOrEqual(40);
    expect(first.x).toBe(48);
    expect(first.x + first.width).toBe(310);
    expect(first.y + first.height).toBeLessThan(second.y);
    expect(first.y + first.height / 2).toBe(72);
    expect(second.y + second.height / 2).toBe(120);
  });

  it('keeps selection on the same row when the graph resizes', () => {
    const narrow = inspectionBand(48, 80, 100, 320);
    const wide = inspectionBand(48, 80, 100, 1280);
    expect(narrow.height).toBe(wide.height);
    expect(narrow.y).toBe(wide.y);
    expect(wide.width - narrow.width).toBe(960);
    expect(inspectionBand(48, 0, 0, 0)).toMatchObject({height:0, width:0});
  });
});
