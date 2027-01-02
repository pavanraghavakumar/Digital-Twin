import { TestBed } from '@angular/core/testing';
import { expect, it, vi } from 'vitest';
import { LiveTime } from './live-time';

it('uses local wall time, stays in sync across views, and releases the ticker', () => {
  vi.useFakeTimers({toFake: ['Date', 'setInterval', 'clearInterval']});
  try {
    vi.setSystemTime(new Date(2026, 3, 2, 23, 59, 59, 700));
    const player = TestBed.createComponent(LiveTime);
    const blueprint = TestBed.createComponent(LiveTime);
    const read = (view: typeof player) => {
      view.detectChanges();
      return view.nativeElement.textContent.trim();
    };
    expect(read(player)).toBe('Live 23:59:59');
    vi.advanceTimersByTime(300);
    expect(read(blueprint)).toBe('Live 00:00:00');
    expect(read(player)).toBe(read(blueprint));
    player.destroy();
    vi.setSystemTime(new Date(2026, 3, 3, 14, 22, 1));
    vi.advanceTimersByTime(1000);
    expect(read(blueprint)).toBe('Live 14:22:02');
    const last = blueprint.componentInstance.now();
    blueprint.destroy();
    vi.advanceTimersByTime(1000);
    expect(blueprint.componentInstance.now()).toBe(last);
  } finally {
    vi.useRealTimers();
  }
});
