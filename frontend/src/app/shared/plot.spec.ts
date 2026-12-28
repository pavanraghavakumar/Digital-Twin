import { describe, expect, it } from 'vitest';
import { projectBar } from './plot';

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
});
