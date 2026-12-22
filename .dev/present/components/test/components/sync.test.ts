// CC-17/4 the correction rule of compared videos, and the choice of lead.
import { describe, expect, test } from 'vitest';
import { pickLead, syncStep, type VideoClock } from '../../src/components/video/sync';

const clock = (o: Partial<VideoClock>): VideoClock => ({ currentTime: 0, duration: 10, playbackRate: 1, paused: false, ended: false, ...o });

describe('CC-17 the correction rule', () => {
  const lead = clock({ currentTime: 5 });

  test('CC-17/4 more than 0.1 s off: re-seeked to the lead', () => {
    const a = syncStep(lead, clock({ currentTime: 5.15 }));
    expect(a.seek).toBe(5);
    expect(a.playbackRate).toBe(1);
  });

  test('CC-17/4 between 0.02 and 0.1 s off: speed nudged 5 % toward the lead', () => {
    expect(syncStep(lead, clock({ currentTime: 5.05 })).playbackRate).toBeCloseTo(0.95, 10);
    expect(syncStep(lead, clock({ currentTime: 4.95 })).playbackRate).toBeCloseTo(1.05, 10);
    expect(syncStep(clock({ currentTime: 5, playbackRate: 2 }), clock({ currentTime: 4.95 })).playbackRate).toBeCloseTo(2.1, 10);
    expect(syncStep(lead, clock({ currentTime: 5.05 })).seek).toBeUndefined();
  });

  test('CC-17/4 within 0.02 s: the lead\'s speed', () => {
    const a = syncStep(lead, clock({ currentTime: 5.01, playbackRate: 0.95 }));
    expect(a.playbackRate).toBe(1);
    expect(a.seek).toBeUndefined();
  });

  test('CC-17/14 a paused follower of a playing lead is played', () => {
    expect(syncStep(lead, clock({ currentTime: 5, paused: true })).play).toBe(true);
  });

  test('CC-17/6 a lead past a shorter follower\'s end: the follower holds its last frame', () => {
    const a = syncStep(clock({ currentTime: 2.5, duration: 3 }), clock({ currentTime: 2, duration: 2, paused: true, ended: true }));
    expect(a.seek).toBeUndefined();
    expect(a.play).toBeUndefined();
    const b = syncStep(clock({ currentTime: 2.5, duration: 3 }), clock({ currentTime: 1.9, duration: 2 }));
    expect(b.pause).toBe(true);
    expect(b.seek).toBe(2);
  });

  test('CC-17/13 a paused lead pauses its followers and pulls far ones', () => {
    const paused = clock({ currentTime: 5, paused: true });
    expect(syncStep(paused, clock({ currentTime: 5.01 })).pause).toBe(true);
    expect(syncStep(paused, clock({ currentTime: 6, paused: true })).seek).toBe(5);
  });
});

describe('CC-17 the lead', () => {
  test('CC-17/12 the longest leads, the first of equals, never one of unknown length', () => {
    expect(pickLead([2, 3, 1])).toBe(1);
    expect(pickLead([3, 3])).toBe(0);
    expect(pickLead([2, Number.NaN])).toBe(0);
  });

  test('CC-17/12 a video of unknown length never leads, wherever it stands', () => {
    expect(pickLead([Number.NaN, 2])).toBe(1);
    expect(pickLead([Number.NaN, 2, 3])).toBe(2);
  });

  test('CC-17/12 a video whose length the browser reports as endless never leads', () => {
    // Chrome reports Infinity for a WebM file whose header holds no duration.
    expect(pickLead([Number.POSITIVE_INFINITY, 2])).toBe(1);
    expect(pickLead([2, Number.POSITIVE_INFINITY, 3])).toBe(2);
  });

  test('CC-17/12 with no length known, the first video leads', () => {
    expect(pickLead([Number.NaN, Number.POSITIVE_INFINITY])).toBe(0);
  });
});
