// The guard of the review keys: two quick presses each decide, a key held down decides
// once. Ported as it was from the older Hub Review 0.13.8 (src/review/keypress.ts), tested there with real keys.
//
// A decision by key is taken at once: one press is one decision, on the file in front, however
// short a time it has been there. Two things a press must not do, and the guard is for them alone:
//
// - Decide while the decision of the press before is still being taken (the hub may be slow):
//   'busy'.
// - Decide again because the key is held. The keyboard repeats a held key, and VS Code does not say
//   whether a press is a repeat, or when a key is let go. A repeat is told by its pace alone: a
//   keyboard waits (a quarter to two thirds of a second, as systems come) and then repeats many
//   times a second.
//
//   So a press that follows another sooner than REPEAT_MS is the same key still down: 'held',
//   nothing decided. A press that follows another within HELD_WITHIN_MS may be the first repeat of
//   a held key: it is watched for REPEAT_MS, counts if no press follows it in that time, and is a
//   held key if one does. A press that follows no other within HELD_WITHIN_MS counts at once.
//
// What that costs master: of two presses sooner than REPEAT_MS after one another the second does
// nothing, and a press within HELD_WITHIN_MS of the one before counts REPEAT_MS after it was
// pressed. What it does not stop: a keyboard set to repeat slower than every REPEAT_MS, or to wait
// HELD_WITHIN_MS or longer before it repeats, and a key let go between its first repeat and its
// second (it would type two letters).

export const REPEAT_MS = 150;
/** Longer than a keyboard waits before it repeats a held key, as systems come. It costs nothing by itself: it says which presses are watched. */
export const HELD_WITHIN_MS = 1000;

/** 'decides': the press decides, and no other does until `done`. 'held': the key is still down. 'busy': the decision of the press before is still being taken. */
export type Press = 'decides' | 'held' | 'busy';
/** Runs `run` once `ms` have passed, unless cancelled. */
export type Later = (ms: number, run: () => void) => { cancel(): void };

/**
 * After the time, and after the presses that came in meanwhile: a timer that falls due while
 * presses are queued would otherwise be served before them.
 */
export const afterPresses: Later = (ms, run) => {
  let on = true;
  const timer = setTimeout(() => setImmediate(() => on && run()), ms);
  return { cancel: () => ((on = false), clearTimeout(timer)) };
};

export class KeyGuard {
  /** When a key of this guard was last pressed, counted or not. */
  private last = -Infinity;
  /** The decision of a press is being taken. */
  private busy = false;
  /** The press that is watched for a repeat. */
  private watched?: { held(): void; timer: { cancel(): void } };

  /** `now`: the clock, in milliseconds, one that only goes forward; `later`: its timer (the tests bring their own). */
  constructor(
    public now: () => number = () => performance.now(),
    private readonly later: Later = afterPresses,
  ) {}

  /** A key was pressed. `then` is told what the press is: at once, or once it was watched for a repeat. */
  press(then: (press: Press) => void): void {
    const now = this.now();
    // (A clock that went back says nothing of the press before.)
    const since = now >= this.last ? now - this.last : Infinity;
    this.last = now;
    const watched = this.watched;
    if (watched) {
      // A press followed the watched one before it counted: the key is down. (Also when the timer is
      // late and the clock says more: in doubt nothing is decided.)
      this.watched = undefined;
      watched.timer.cancel();
      watched.held();
      return then('held');
    }
    if (since < REPEAT_MS) return then('held');
    if (this.busy) return then('busy');
    const decides = () => ((this.busy = true), then('decides'));
    if (since >= HELD_WITHIN_MS) return decides();
    // (No decision starts while a press is watched: one more press ends the watch, and nothing else decides.)
    const mine = { held: () => then('held'), timer: this.later(REPEAT_MS, () => this.watched === mine && ((this.watched = undefined), decides())) };
    this.watched = mine;
  }

  /** The press as a promise: what it is, at once or once it was watched. */
  pressed(): Promise<Press> {
    return new Promise((then) => this.press(then));
  }

  /** The decision of the press that decided was taken, or refused. */
  done(): void {
    this.busy = false;
  }

  /** A refused key can still be held down when the next file is ready. */
  refused(): void {
    this.last = this.now();
    const watched = this.watched;
    if (watched) {
      this.watched = undefined;
      watched.timer.cancel();
      watched.held();
    }
  }

  /** Is a decision of this guard being taken now? */
  get deciding(): boolean {
    return this.busy;
  }

  resetWhenIdle(): boolean {
    if (this.busy || this.watched) return false;
    this.last = -Infinity;
    return true;
  }
}

/**
 * The words of a refusal, said once for a key held down: a held key repeats many times a second,
 * and each repeat is refused with the same words. They are said again once the key was let go for
 * HELD_WITHIN_MS, for another key, or when the words change.
 */
export class KeyWords {
  private hold?: { command: string; letter?: string; at: number; word?: string };
  constructor(private readonly say: (word: string) => void) {}

  press(command?: string, letter?: string, say = this.say): (word: string) => void {
    if (!command) {
      this.reset();
      return say;
    }
    const at = performance.now();
    let hold = this.hold;
    if (!hold || command !== hold.command || letter !== hold.letter || at - hold.at >= HELD_WITHIN_MS) this.hold = hold = { command, letter, at };
    hold.at = at;
    return (word) => {
      if (hold.word === word) return;
      hold.word = word;
      say(word);
    };
  }

  reset(): void {
    this.hold = undefined;
  }
}

/** How long `s` waits for other review keys before it sends. */
export const SEND_ALONE_MS = 400;

/**
 * `s` sends at once with no list first, so a word typed into a review page by mistake must not
 * send. The send waits SEND_ALONE_MS after the key and sends only when no other review key was
 * pressed meanwhile (the old `SendKeyGuard` of the older Hub Review 0.13.8). Every review key calls `typed`.
 */
export class SendKeyGuard {
  private presses = 0;

  constructor(private readonly waitMs = SEND_ALONE_MS) {}

  /** A review key was pressed. */
  typed(): void {
    this.presses++;
  }

  /** Waits, and answers whether no other review key was pressed meanwhile. */
  async alone(): Promise<boolean> {
    const before = this.presses;
    await new Promise((resolve) => setTimeout(resolve, this.waitMs));
    return before === this.presses;
  }
}
