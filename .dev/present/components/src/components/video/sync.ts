/**
 * The rule that keeps compared videos in step: one lead, the others corrected on every frame.
 *
 * Copying play, pause and seek alone leaves a follower that loaded late frozen at 0 s; a
 * correction on every frame brought a follower 0.7 s late to within 0.02 s.
 */

/** Beyond this many seconds off, a follower is re-seeked. */
export const HARD_SYNC_S = 0.1;
/** Beyond this many seconds off (and within HARD_SYNC_S), a follower's speed is nudged. */
export const SOFT_SYNC_S = 0.02;
/** How much the speed is nudged: 5 %. */
export const NUDGE = 0.05;

/** What the rule reads of a video. */
export interface VideoClock {
  currentTime: number;
  duration: number;
  playbackRate: number;
  paused: boolean;
  ended: boolean;
}

/** What the rule tells a follower to do; absent fields are left as they are. */
export interface SyncAction {
  seek?: number;
  playbackRate?: number;
  play?: boolean;
  pause?: boolean;
}

/**
 * Returns the correction for one follower on one frame of the lead.
 *
 * @param lead - The lead video, playing or paused.
 * @param follower - One follower.
 * @returns While the lead plays: when the lead is past the follower's end, pause at the end
 *   (seek to duration only if not already there) and no re-seek after; else, with d = follower
 *   − lead: |d| > HARD_SYNC_S → seek to the lead's time and the lead's rate; SOFT_SYNC_S < |d|
 *   ≤ HARD_SYNC_S → rate lead × (1 − NUDGE) when ahead, × (1 + NUDGE) when behind; else the
 *   lead's rate; and play when paused and not ended. While the lead is paused: pause, and seek
 *   when |d| > HARD_SYNC_S.
 */
export function syncStep(lead: VideoClock, follower: VideoClock): SyncAction {
  const offset = follower.currentTime - lead.currentTime;
  if (lead.paused) {
    const action: SyncAction = {};
    if (!follower.paused) action.pause = true;
    if (Math.abs(offset) > HARD_SYNC_S) action.seek = lead.currentTime;
    return action;
  }
  // The clamp to the follower's end comes first, so a shorter video holds its last frame
  // instead of being pulled back to a time it does not have.
  if (lead.currentTime >= follower.duration) {
    const action: SyncAction = {};
    if (!follower.paused) action.pause = true;
    if (follower.currentTime !== follower.duration) action.seek = follower.duration;
    return action;
  }
  const action: SyncAction = { playbackRate: lead.playbackRate };
  if (Math.abs(offset) > HARD_SYNC_S) {
    action.seek = lead.currentTime;
  } else if (Math.abs(offset) > SOFT_SYNC_S) {
    action.playbackRate = lead.playbackRate * (offset > 0 ? 1 - NUDGE : 1 + NUDGE);
  }
  // An ended follower is not played: play() would restart it from 0 s.
  if (follower.paused && !follower.ended) action.play = true;
  return action;
}

/**
 * Returns which video leads: the longest, so every other one can hold its last frame until it
 * ends; the first of equals. A video whose length is unknown never leads: its duration is NaN
 * before its metadata arrives, and Infinity when the browser cannot tell (a WebM file whose
 * header holds no duration).
 *
 * @param durations - Each video's duration in seconds; NaN or Infinity while unknown.
 * @returns The index of the longest video of known length; 0 when no length is known.
 */
export function pickLead(durations: readonly number[]): number {
  let lead = -1;
  durations.forEach((d, i) => {
    if (Number.isFinite(d) && (lead < 0 || d > durations[lead])) lead = i;
  });
  return Math.max(lead, 0);
}
