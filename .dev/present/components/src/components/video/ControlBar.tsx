/**
 * The one control bar of a video comparison: play and pause, scrub, speed, one frame back and
 * forward. It drives the group; the videos themselves show no controls.
 */
import { useState } from 'react';
import { deckGuards } from '../guards';
import styles from './ControlBar.module.css';
import type { SyncGroup } from './useSyncGroup';

/** The speeds offered, in the order shown. */
const SPEEDS = [0.25, 0.5, 1, 2];

/** Props of ControlBar. */
export interface ControlBarProps {
  group: SyncGroup;
  /** The lead's current time and duration, for the scrub bar. */
  time: number;
  duration: number;
  paused: boolean;
}

/**
 * Renders buttons labelled "Play" / "Pause", "Previous frame", "Next frame", a range input
 * labelled "Position" over [0, duration], and a select labelled "Speed" (0.25, 0.5, 1, 2).
 * Root carries deckGuards([' ']): the arrows and space it uses never reach the deck.
 */
export function ControlBar({ group, time, duration, paused }: ControlBarProps) {
  const [rate, setRate] = useState(1);
  const known = Number.isFinite(duration) && duration > 0;
  return (
    <div className={styles.bar} role="group" aria-label="Video controls" {...deckGuards([' '])}>
      <button type="button" className={styles.button} onClick={() => (paused ? group.play() : group.pause())}>
        {paused ? 'Play' : 'Pause'}
      </button>
      <button type="button" className={styles.button} aria-label="Previous frame" onClick={() => group.step(-1)}>
        ◀︎|
      </button>
      <button type="button" className={styles.button} aria-label="Next frame" onClick={() => group.step(1)}>
        |▶︎
      </button>
      <input
        className={styles.scrub}
        type="range"
        aria-label="Position"
        min={0}
        max={known ? duration : 0}
        step="any"
        value={known ? Math.min(time, duration) : 0}
        disabled={!known}
        onChange={(e) => group.seek(Number(e.currentTarget.value))}
      />
      <span className={styles.time}>
        {formatTime(time)} / {formatTime(known ? duration : 0)}
      </span>
      <select
        className={styles.speed}
        aria-label="Speed"
        value={String(rate)}
        onChange={(e) => {
          const next = Number(e.currentTarget.value);
          setRate(next);
          group.setRate(next);
        }}
      >
        {SPEEDS.map((s) => (
          <option key={s} value={String(s)}>
            {s}×
          </option>
        ))}
      </select>
    </div>
  );
}

/** A time as m:ss.s. */
function formatTime(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}
