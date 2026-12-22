// Acting once a burst of events is over, without waiting for ever when it never is.

export interface Settled {
  /** An event came. */
  touch(): void;
  dispose(): void;
}

/** Runs `fn` once no event came for `quietMs`, and at the latest `maxMs` after the first event not yet acted on. */
export function settled(fn: () => void, quietMs: number, maxMs: number): Settled {
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let latest: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    clearTimeout(quiet);
    clearTimeout(latest);
    quiet = latest = undefined;
    fn();
  };
  return {
    touch() {
      clearTimeout(quiet);
      quiet = setTimeout(run, quietMs);
      latest ??= setTimeout(run, maxMs);
    },
    dispose() {
      clearTimeout(quiet);
      clearTimeout(latest);
      quiet = latest = undefined;
    },
  };
}
