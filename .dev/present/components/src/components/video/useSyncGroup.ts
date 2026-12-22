/**
 * Runs the sync rule over a group of video elements while they are live.
 */
import { useEffect, useMemo, useState, type RefObject } from 'react';
import { pickLead, syncStep, type SyncAction } from './sync';

/** The group's controls, for the shared control bar. */
export interface SyncGroup {
  /** The lead's index (pickLead), once every video's metadata has arrived. */
  lead: number;
  play(): void;
  pause(): void;
  /** Seeks every video to t seconds of the lead, each clamped to its own end. */
  seek(t: number): void;
  /** Sets every video's speed. */
  setRate(rate: number): void;
  /** Steps every video by `frames` frames (negative for back) at the given frame rate, paused. */
  step(frames: number, fps?: number): void;
}

/**
 * Keeps the videos in step.
 *
 * @param videos - The video elements, in item order.
 * @param enabled - False tears the correction down (the component is not live).
 * @returns The group's controls.
 */
export function useSyncGroup(videos: readonly RefObject<HTMLVideoElement | null>[], enabled: boolean): SyncGroup {
  const [lead, setLead] = useState(0);
  const [known, setKnown] = useState(false);

  // Every element present, or none: the group acts only on a full set.
  const elements = (): HTMLVideoElement[] | undefined => {
    const all = videos.map((r) => r.current);
    return all.every((v): v is HTMLVideoElement => !!v) ? all : undefined;
  };

  useEffect(() => {
    setKnown(false);
    if (!enabled) return;
    const all = elements();
    if (!all) return;
    // NaN until a video's metadata arrives; after it, a length the browser cannot tell is
    // Infinity, and pickLead passes it over. A length learned later (durationchange) picks again.
    const update = () => {
      const durations = all.map((v) => (v.readyState >= 1 ? v.duration : Number.NaN));
      if (durations.some((d) => Number.isNaN(d))) return;
      setLead(pickLead(durations));
      setKnown(true);
    };
    update();
    for (const v of all) {
      v.addEventListener('loadedmetadata', update);
      v.addEventListener('durationchange', update);
    }
    return () => {
      for (const v of all) {
        v.removeEventListener('loadedmetadata', update);
        v.removeEventListener('durationchange', update);
      }
    };
    // The refs are stable; their elements are read once the group is enabled.
  }, [enabled, videos]);

  useEffect(() => {
    if (!enabled || !known) return;
    const all = elements();
    if (!all) return;
    const leader = all[lead];
    const followers = all.filter((_, i) => i !== lead);
    let armed = false;
    let stopped = false;
    let handle = 0;
    const hasFrameCallback = typeof leader.requestVideoFrameCallback === 'function';

    const correct = () => {
      for (const f of followers) {
        // A follower still seeking already holds its target time; a second seek would only
        // delay it further.
        if (!f.seeking) apply(f, syncStep(leader, f));
      }
    };
    const onFrame = () => {
      armed = false;
      if (stopped) return;
      correct();
      if (!leader.paused) arm();
    };
    // The frame callback stops while the lead is paused, so it is re-armed on 'play'; the flag
    // keeps a single chain running.
    const arm = () => {
      if (armed || stopped) return;
      armed = true;
      handle = hasFrameCallback ? leader.requestVideoFrameCallback(onFrame) : requestAnimationFrame(onFrame);
    };
    // The followers mirror the lead's seek at once, so a scrub does not wait for a frame.
    const onSeeked = () => {
      for (const f of followers) {
        const t = Math.min(leader.currentTime, f.duration);
        if (f.currentTime !== t) f.currentTime = t;
      }
    };
    leader.addEventListener('play', arm);
    leader.addEventListener('seeked', onSeeked);
    if (!leader.paused) arm();
    return () => {
      stopped = true;
      leader.removeEventListener('play', arm);
      leader.removeEventListener('seeked', onSeeked);
      if (armed) {
        if (hasFrameCallback) leader.cancelVideoFrameCallback(handle);
        else cancelAnimationFrame(handle);
      }
    };
  }, [enabled, known, lead, videos]);

  return useMemo<SyncGroup>(() => {
    const each = (f: (v: HTMLVideoElement) => void) => elements()?.forEach(f);
    return {
      lead,
      play() {
        const all = elements();
        if (!all) return;
        const leader = all[lead];
        // A follower the lead is already past holds its last frame instead.
        for (const v of all) if (v === leader || leader.currentTime < v.duration) void v.play().catch(() => {});
      },
      pause() {
        each((v) => v.pause());
      },
      seek(t) {
        each((v) => {
          v.currentTime = clamp(t, v.duration);
        });
      },
      setRate(rate) {
        each((v) => {
          v.playbackRate = rate;
        });
      },
      step(frames, fps = 30) {
        each((v) => {
          v.pause();
          v.currentTime = clamp(v.currentTime + frames / fps, v.duration);
        });
      },
    };
  }, [lead, videos]);
}

/** Applies one correction to a follower; absent fields leave it as it is. */
function apply(video: HTMLVideoElement, action: SyncAction): void {
  if (action.pause) video.pause();
  if (action.seek !== undefined) video.currentTime = action.seek;
  if (action.playbackRate !== undefined && video.playbackRate !== action.playbackRate) {
    video.playbackRate = action.playbackRate;
  }
  if (action.play) void video.play().catch(() => {});
}

/** A time kept within [0, duration]; a duration not known yet does not clamp. */
function clamp(t: number, duration: number): number {
  return Math.max(0, Number.isNaN(duration) ? t : Math.min(t, duration));
}
