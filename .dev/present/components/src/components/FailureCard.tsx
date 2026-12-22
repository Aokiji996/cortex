/**
 * The readable card a component shows in place of content it cannot show, so a talk never
 * shows a blank box.
 */
import styles from './FailureCard.module.css';

/** Why a component shows a card. */
export type FailureReason =
  | 'no-still'
  | 'not-drawn'
  | 'not-found'
  | 'too-large'
  | 'unreadable'
  | 'no-3d'
  | 'format'
  | 'items'
  | 'stopped';

/**
 * Returns the card's text for a reason, in plain words.
 *
 *   no-still    Not drawn yet: it draws once it is near the screen and a place is free.
 *   not-drawn   Diagram not drawn yet: its picture is made when the pages are built.
 *   not-found   File not found: <detail>
 *   too-large   File too large to show: <detail>
 *   unreadable  This file cannot be read: <detail>
 *   no-3d       This browser cannot draw 3D.
 *   format      This video's format does not play in the browser: <detail>
 *   items       <detail> (a comparison whose items do not fit its mode)
 *   stopped     This figure stopped: <detail> (an error while it was drawn: Stopped.tsx)
 *
 * @param reason - Why.
 * @param detail - The file or the specifics, appended as shown above.
 */
export function failureText(reason: FailureReason, detail?: string): string {
  const text = TEXTS[reason];
  if (reason === 'items') return detail ?? text;
  if (!NAMES_DETAIL.has(reason)) return text;
  return detail ? `${text}: ${detail}` : `${text}.`;
}

/** Each reason's sentence; for the reasons in NAMES_DETAIL, the part before the colon. */
const TEXTS: Record<FailureReason, string> = {
  'no-still': 'Not drawn yet: it draws once it is near the screen and a place is free.',
  'not-drawn': 'Diagram not drawn yet: its picture is made when the pages are built.',
  'not-found': 'File not found',
  'too-large': 'File too large to show',
  unreadable: 'This file cannot be read',
  'no-3d': 'This browser cannot draw 3D.',
  format: "This video's format does not play in the browser",
  items: "This comparison's items do not fit its mode.",
  stopped: 'This figure stopped',
};

/** The reasons whose card names the file or the specifics after a colon. */
const NAMES_DETAIL: ReadonlySet<FailureReason> = new Set(['not-found', 'too-large', 'unreadable', 'format', 'stopped']);

/** Props of FailureCard. */
export interface FailureCardProps {
  reason: FailureReason;
  detail?: string;
}

/**
 * The card: failureText in a bordered box the size of the content it replaces, role "note",
 * with its reason as `data-pp-failure`, so a host can tell a figure that could not be drawn.
 */
export function FailureCard({ reason, detail }: FailureCardProps) {
  // A span, so the card is allowed wherever its content was, inside a paragraph too.
  return (
    <span role="note" className={styles.card} data-pp-failure={reason}>
      {failureText(reason, detail)}
    </span>
  );
}
