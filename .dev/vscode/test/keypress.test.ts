// Ported as it was from the older Hub Review 0.13.8 (test/keypress.test.ts): the key guard of src/review/keypress.ts.
// A decision by key: a press decides at once, one press is one decision, and a key that is held decides once,
// whatever the keyboard's repeat does. No file has to have been in front for any length of time.
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { afterPresses, HELD_WITHIN_MS, KeyGuard, KeyWords, REPEAT_MS, type Press } from '../src/review/keypress.ts';

/**
 * A guard on a clock the test moves, and a review round: each decision is answered by the hub after `hubMs`,
 * and then the next file is in front (or the same one, when the review stays on the file).
 */
function round(hubMs = 60, moves = true) {
  let t = 10_000;
  const timers: Array<{ at: number; run(): void; off: boolean }> = [];
  const guard = new KeyGuard(
    () => t,
    (ms, run) => {
      const timer = { at: t + ms, run, off: false };
      timers.push(timer);
      return { cancel: () => void (timer.off = true) };
    },
  );
  let front = 1;
  const decided: Array<{ file: number; at: number }> = [];
  const said: Press[] = [];
  /** The clock moves on, and what falls due on the way happens when it is due. */
  const to = (at: number) => {
    for (;;) {
      const [due] = timers.filter((x) => !x.off && x.at <= at).sort((a, b) => a.at - b.at);
      if (!due) break;
      t = Math.max(t, due.at);
      due.off = true;
      due.run();
    }
    t = Math.max(t, at);
  };
  const r = {
    decided,
    said,
    refused: () => guard.refused(),
    files: () => decided.map((d) => d.file),
    get now() {
      return t;
    },
    wait: (ms: number) => to(t + ms),
    /** The key is pressed (or repeats) now. */
    press() {
      guard.press((press) => {
        said.push(press);
        if (press !== 'decides') return;
        decided.push({ file: front, at: t });
        // the hub answers, and the review moves on
        timers.push({ at: t + hubMs, off: false, run: () => (guard.done(), void (front += moves ? 1 : 0)) });
      });
    },
    /** The key is held for `ms`: the keyboard repeats it after `delay`, then every `every`. */
    hold(ms: number, delay: number, every: number) {
      const start = t;
      r.press();
      for (let at = delay; at <= ms; at += every) (to(start + at), r.press());
      to(start + ms);
    },
  };
  return r;
}

/** Keyboards as they are set: the wait before the first repeat, then the pace (X, GNOME, Windows as it comes and at its shortest wait, macOS as it comes, and slow ones up to the guard's limits). */
const KEYBOARDS = [[660, 40], [500, 30], [500, 33], [250, 33], [900, 33], [375, 90], [525, 90], [225, 30], [750, 140]];

describe('a decision by key', () => {
  it('a refused press during navigation cannot start deciding when its held key repeats in the new file', () => {
    const r = round();
    r.refused();
    r.wait(450);
    r.press();
    r.wait(30);
    r.refused();
    r.wait(30);
    r.press();
    r.wait(HELD_WITHIN_MS);
    expect(r.files()).toEqual([]);
    r.press();
    expect(r.files()).toEqual([1]);
  });
  it('is taken at once: nothing has to have been in front for any time', () => {
    const r = round();
    r.press();
    expect([r.said, r.decided]).toEqual([['decides'], [{ file: 1, at: 10_000 }]]);
  });

  it('is one for a key that is held, two seconds or seven, the hub quick or slow, the review moving on or staying on the file, however an ordinary keyboard repeats', () => {
    for (const [delay, every] of KEYBOARDS)
      for (const ms of [2000, 7000])
        for (const hubMs of [5, 60, 400, 2500])
          for (const moves of [true, false]) {
            const r = round(hubMs, moves);
            r.hold(ms, delay, every);
            r.wait(3000); // (and nothing comes after the key is let go)
            expect(r.files(), `held ${ms} ms, repeat after ${delay} ms then every ${every} ms, the hub answering after ${hubMs} ms, ${moves ? 'moving on' : 'staying'}`).toEqual([1]);
          }
  });

  it(`two presses both count when they are ${REPEAT_MS} ms apart or more; the second counts ${REPEAT_MS} ms after it was pressed, once it is seen that no repeat follows it`, () => {
    for (const apart of [REPEAT_MS, 200, 300, 660, HELD_WITHIN_MS - 1]) {
      const r = round();
      r.press();
      r.wait(apart);
      r.press();
      expect(r.files(), `${apart} ms apart, before the second is seen through`).toEqual([1]);
      r.wait(REPEAT_MS);
      expect(r.decided, `${apart} ms apart`).toEqual([
        { file: 1, at: 10_000 },
        { file: 2, at: 10_000 + apart + REPEAT_MS },
      ]);
    }
    expect([REPEAT_MS, HELD_WITHIN_MS]).toEqual([150, 1000]);
  });

  it('a press that comes later after the one before than any keyboard waits before it repeats counts at once', () => {
    const r = round();
    r.press();
    r.wait(HELD_WITHIN_MS);
    r.press();
    expect(r.decided).toEqual([
      { file: 1, at: 10_000 },
      { file: 2, at: 10_000 + HELD_WITHIN_MS },
    ]);
  });

  it(`a second press sooner than ${REPEAT_MS} ms after the first does nothing: it cannot be told from a held key`, () => {
    for (const apart of [1, 60, 100, REPEAT_MS - 1]) {
      const r = round();
      r.press();
      r.wait(apart);
      r.press();
      r.wait(3000);
      expect([r.files(), r.said], `${apart} ms apart`).toEqual([[1], ['decides', 'held']]);
    }
  });

  it(`master goes through files as fast as the decisions are taken: presses that each come after the decision before was taken all count, one every ${REPEAT_MS} ms and the hub's answer at the fastest`, () => {
    const hubMs = 60;
    const r = round(hubMs);
    for (let i = 0; i < 5; i++) (r.press(), r.wait(REPEAT_MS + hubMs + 1));
    r.wait(REPEAT_MS);
    expect(r.files()).toEqual([1, 2, 3, 4, 5]);
    // pressed faster than that, a press meets the decision of the one before still being taken, and does nothing
    const fast = round(hubMs);
    for (let i = 0; i < 5; i++) (fast.press(), fast.wait(200));
    fast.wait(REPEAT_MS);
    expect([fast.files(), fast.said]).toEqual([[1, 2, 3], ['decides', 'decides', 'busy', 'decides', 'busy']]);
  });

  it('a press while the decision of the press before is still being taken decides nothing, and the next one after the answer decides', () => {
    const r = round(2500, false);
    r.press();
    r.wait(700);
    r.press(); // the hub has not answered
    expect(r.said).toEqual(['decides', 'busy']); // (said at once: nothing is watched while a decision is being taken)
    r.wait(700);
    r.press();
    expect([r.files(), r.said]).toEqual([[1], ['decides', 'busy', 'busy']]);
    r.wait(1500); // the answer came
    r.press();
    r.wait(REPEAT_MS);
    expect([r.files(), r.said]).toEqual([[1, 1], ['decides', 'busy', 'busy', 'decides']]);
  });

  it('a press that comes while the one before is still watched makes both a held key, also when the timer of the first is late: in doubt nothing is decided', () => {
    // (the extension host was busy: the timer is late, and the next press is handled before it)
    let t = 0;
    const timers: Array<() => void> = [];
    const guard = new KeyGuard(
      () => t,
      (_ms, run) => {
        let on = true;
        timers.push(() => on && run());
        return { cancel: () => void (on = false) };
      },
    );
    const said: string[] = [];
    guard.press((p) => said.push(`first ${p}`));
    expect(guard.resetWhenIdle()).toBe(false);
    guard.done();
    t = 500;
    guard.press((p) => said.push(`second ${p}`)); // watched for a repeat
    expect(said).toEqual(['first decides']);
    expect(guard.resetWhenIdle()).toBe(false);
    t = 500 + REPEAT_MS + 50;
    guard.press((p) => said.push(`third ${p}`));
    expect(said).toEqual(['first decides', 'second held', 'third held']);
    for (const run of timers.splice(0)) run(); // the late timer does nothing more
    expect(said).toEqual(['first decides', 'second held', 'third held']);
    // and a watched press whose turn comes while a decision is being taken does not decide
    t += HELD_WITHIN_MS;
    guard.press((p) => said.push(`fourth ${p}`));
    t += 300;
    guard.press((p) => said.push(`fifth ${p}`));
    expect(said.slice(3)).toEqual(['fourth decides', 'fifth busy']);
    guard.done();
    expect(guard.resetWhenIdle()).toBe(true);
    guard.press(p => said.push(p));
    expect(said.at(-1)).toBe('decides');
  });

  it('a clock that went back says nothing of the press before: the press counts', () => {
    let t = 50_000;
    const guard = new KeyGuard(() => t, () => ({ cancel() {} }));
    const said: Press[] = [];
    guard.press((p) => said.push(p));
    guard.done();
    t = 10_000;
    guard.press((p) => said.push(p));
    expect(said).toEqual(['decides', 'decides']);
  });

  describe('what it does not stop, said as it is', () => {
    it(`a keyboard set to repeat slower than every ${REPEAT_MS} ms: each repeat is a press`, () => {
      const r = round();
      r.hold(2000, 500, 400);
      r.wait(1000);
      expect(r.files().length).toBeGreaterThan(1);
    });
    it(`a keyboard set to wait ${HELD_WITHIN_MS} ms or longer before it repeats: its first repeat is a press`, () => {
      const r = round();
      r.hold(2500, 1200, 33);
      r.wait(1000);
      expect(r.files()).toEqual([1, 2]);
    });
    it('a key let go just after its first repeat, before a second one came: two presses, as it would type two letters', () => {
      const r = round();
      r.hold(670, 660, 40);
      r.wait(1000);
      expect(r.files()).toEqual([1, 2]);
    });
  });
});

describe('the timer of a watched press', () => {
  it('is served after what came in meanwhile: a press that waited while the program was busy is handled before the watch runs out', async () => {
    const order: string[] = [];
    const done = new Promise<void>((resolve) => afterPresses(10, () => (order.push('the watch runs out'), resolve())));
    // something comes in from outside (as a key press does), and the program is busy past the timer's time
    const came = new Promise<void>((resolve) => fs.stat(import.meta.filename, () => (order.push('what came in'), resolve())));
    const until = Date.now() + 80;
    while (Date.now() < until);
    await Promise.all([done, came]);
    expect(order).toEqual(['what came in', 'the watch runs out']);
  });
  it('does nothing when what came in meanwhile cancels it, though its time had run out: the press that waited ends the watch', async () => {
    let ran = false;
    const watch = afterPresses(10, () => (ran = true));
    const came = new Promise<void>((resolve) => fs.stat(import.meta.filename, () => (watch.cancel(), resolve())));
    const until = Date.now() + 80;
    while (Date.now() < until);
    await came;
    await new Promise((r) => setTimeout(r, 60));
    expect(ran).toBe(false);
  });
  it('does nothing once it is cancelled', async () => {
    let ran = false;
    afterPresses(10, () => (ran = true)).cancel();
    await new Promise((r) => setTimeout(r, 60));
    expect(ran).toBe(false);
  });
});

it('speaks each refusal once through a hold and rearms after a second of silence', () => {
  vi.useFakeTimers();
  try {
    const say = vi.fn(), words = new KeyWords(say);
    words.press('next', 'j')('still opening');
    for (let i = 0; i < 20; i++) {
      vi.advanceTimersByTime(90);
      words.press('next', 'j')('still opening');
    }
    words.press('approveInFront', 'a')('press a again');
    vi.advanceTimersByTime(999);
    words.press('approveInFront', 'a')('press a again');
    vi.advanceTimersByTime(1000);
    words.press('approveInFront', 'a')('press a again');
    expect(say.mock.calls.flat()).toEqual(['still opening', 'press a again', 'press a again']);
  } finally { vi.useRealTimers(); }
});

it('speaks the same refusal for different review keys, including aliases of one command', () => {
  const say = vi.fn(), words = new KeyWords(say);
  for (const [command, letter] of [['approveInFront', 'a'], ['rejectInFront', 'r'], ['next', 'j'], ['next', 'n']])
    words.press(command, letter)('no decision');
  expect(say.mock.calls.flat()).toEqual(Array(4).fill('no decision'));
});

it('speaks for separate commands bound to the same letter, even if their replies arrive out of order', () => {
  const say = vi.fn(), words = new KeyWords(say);
  const first = words.press('approveInFront', 'a');
  const second = words.press('approveFile', 'a');
  second('no decision');
  first('no decision');
  expect(say.mock.calls.flat()).toEqual(['no decision', 'no decision']);
});

it('always speaks for non-key commands and breaks the preceding hold', () => {
  const say = vi.fn(), words = new KeyWords(say);
  words.press('approveInFront', 'a')('no decision');
  words.press()('no decision');
  words.press()('no decision');
  words.press('approveInFront', 'a')('no decision');
  expect(say.mock.calls.flat()).toEqual(Array(4).fill('no decision'));
});

it('speaks again when the refusal changes during the same hold or another key intervenes silently', () => {
  const say = vi.fn(), words = new KeyWords(say);
  words.press('approveInFront', 'a')('opening');
  words.press('approveInFront', 'a')('still busy');
  words.press('next', 'j');
  words.press('approveInFront', 'a')('still busy');
  expect(say.mock.calls.flat()).toEqual(['opening', 'still busy', 'still busy']);
});
