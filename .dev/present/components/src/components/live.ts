/**
 * The lifecycle every component that runs live follows, and the marks it leaves on its drawing
 * area.
 *
 * Not live (not granted, exporting, on the server): the still picture, or a card. Live: the
 * component mounts its engine in an effect. Revoked: the engine's teardown runs, the still
 * picture returns. Safe on the server: nothing here touches the browser outside an effect.
 */
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useLive } from '../host/context';
import { failureText, type FailureReason } from './FailureCard';

/** Where a live component is: not live, drawing its starting view, drawn, or unable to draw. */
export type LiveState = 'idle' | 'loading' | 'ready' | 'failed';

/** An attribute as the reading rules pass it (text) or as a caller passes it (typed). */
export type Attr<T> = T | string;

/** Props every component receives from the reading rules beside its attributes. */
export interface CallExtras {
  /**
   * The served path of the call's still picture (`cache/<talk>/stills/<key>.png`), whether or
   * not it is taken yet; its file name without `.png` is the call's still key.
   */
  still?: string;
  /** The call's 1-based line in the talk file, as text; rendered as `data-line` on the figure. */
  line?: string;
}

/** What useLiveComponent gives a component. */
export interface LiveComponent {
  /** Put on the drawing area (Figure's contentRef). */
  ref: RefObject<HTMLElement | null>;
  /** Whether the engine may run now (useLive). */
  live: boolean;
  /** idle while not live; loading again whenever live turns true. */
  state: LiveState;
  /** Set when state is failed. */
  failure?: { reason: FailureReason; detail?: string };
  /**
   * The failure of the last grant, kept after it ends until a later grant draws, so a
   * component that stopped running with no still picture still says why it could not draw
   * (shownWhenIdle).
   */
  lastFailure?: { reason: FailureReason; detail?: string };
  /**
   * Spread on the drawing area (Figure's contentProps): `data-pp-call` (the still key, when the
   * call has a still path), `data-pp-state`, and `data-pp-reason` when failed, in plain words.
   */
  marks: Record<string, string | undefined>;
  /** Called by the engine once its starting view is drawn. */
  ready(): void;
  /** Called by the engine when it cannot draw. */
  fail(reason: FailureReason, detail?: string): void;
}

/**
 * Returns a call's still key: the file name of its still path, without `.png`.
 *
 * @param still - The still picture's served path.
 */
export function stillKeyOf(still: string | undefined): string | undefined {
  if (still === undefined) return undefined;
  return still.slice(still.lastIndexOf('/') + 1).replace(/\.png$/, '');
}

/**
 * Runs the lifecycle for one component.
 *
 * @param still - The call's still path, for its key.
 * @param wanted - Whether the component asks to be live (useLive); true when absent.
 */
export function useLiveComponent(still?: string, wanted = true): LiveComponent {
  const ref = useRef<HTMLElement | null>(null);
  const live = useLive(ref, wanted);
  // What the engine reported for the current grant; cleared whenever live changes, so each
  // grant starts loading again and a revoke returns to idle.
  const [report, setReport] = useState<Report>();
  const [reportedFor, setReportedFor] = useState(live);
  if (reportedFor !== live) {
    setReportedFor(live);
    setReport(undefined);
  }
  // Read by ready and fail, so a report arriving after a revoke is dropped.
  const liveNow = useRef(live);
  liveNow.current = live;

  const ready = useCallback(() => {
    if (liveNow.current) setReport({ state: 'ready' });
  }, []);
  const fail = useCallback((reason: FailureReason, detail?: string) => {
    if (liveNow.current) setReport({ state: 'failed', failure: { reason, detail } });
  }, []);
  // Kept across the end of a grant; a grant that draws clears it.
  const [lastFailure, setLastFailure] = useState<Report['failure']>();
  if (live && report?.state === 'failed' && lastFailure !== report.failure) setLastFailure(report.failure);
  if (live && report?.state === 'ready' && lastFailure !== undefined) setLastFailure(undefined);

  const state: LiveState = !live ? 'idle' : (report?.state ?? 'loading');
  const failure = live ? report?.failure : undefined;

  // Let go while it is far from the screen, a component that was drawn keeps the height it had until
  // it is drawn again, as long as its width stays: the page's length does not change as one scrolls.
  const had = useRef<{ w: number; h: number }>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (state !== 'ready') {
      const kept = state === 'failed' ? undefined : had.current;
      el.style.minHeight = kept && kept.w === el.clientWidth ? `${kept.h}px` : '';
      return;
    }
    el.style.minHeight = '';
    const seen = () => (had.current = { w: el.clientWidth, h: el.offsetHeight });
    seen();
    const observer = new ResizeObserver(seen);
    observer.observe(el);
    return () => observer.disconnect();
  }, [state]);
  return {
    ref,
    live,
    state,
    failure,
    lastFailure,
    marks: {
      'data-pp-call': stillKeyOf(still),
      'data-pp-state': state,
      'data-pp-reason': failure && failureText(failure.reason, failure.detail),
    },
    ready,
    fail,
  };
}

/** What the engine reported for one grant. */
interface Report {
  state: 'ready' | 'failed';
  failure?: { reason: FailureReason; detail?: string };
}

/**
 * The failure a component that is not live names on its card when it has no still picture: the last
 * grant's, while the file it names is still the component's and the host is not exporting
 * (an export prints still pictures only). A browser without 3D is left to the viewers' own rule.
 *
 * @param live - The component's lifecycle.
 * @param files - The files the component draws; a failure naming another is out of date.
 * @param exporting - Whether the host is exporting.
 */
export function shownWhenIdle(
  live: LiveComponent,
  files: readonly string[],
  exporting: boolean,
): { reason: FailureReason; detail?: string } | undefined {
  const failure = live.lastFailure;
  if (live.live || exporting || !failure || failure.reason === 'no-3d') return undefined;
  return failure.detail === undefined || files.includes(failure.detail) ? failure : undefined;
}
