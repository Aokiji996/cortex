import { expect, it, vi } from 'vitest';
import { settled } from '../src/review/settle.ts';

it('acts once a burst is over, and at the latest after the longest wait', () => {
  vi.useFakeTimers();
  try {
    const fn = vi.fn();
    const s = settled(fn, 100, 300);
    s.touch();
    vi.advanceTimersByTime(50);
    s.touch();
    vi.advanceTimersByTime(99);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) {
      s.touch();
      vi.advanceTimersByTime(50);
    }
    expect(fn).toHaveBeenCalledTimes(2); // at the latest 300 ms into a burst that goes on
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(3); // and once it is over
    s.touch();
    s.dispose();
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});
