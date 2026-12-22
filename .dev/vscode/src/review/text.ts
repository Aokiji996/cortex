// What a page of the review shows of a file's bytes: text as it is, and a line saying what the
// bytes are when they are too many or no text.

import { createHash } from 'node:crypto';

/** The most bytes a page shows. */
export const SHOWN = 8 * 1024 * 1024;

export const tooLarge = (size: number): string => `File of ${size} bytes: too large to show here.\n`;

/** The git blob hash of these bytes: the name the hub gives a file's content. */
export const blobHash = (bytes: Buffer): string => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** A file's bytes as the text to show. Bytes that are not text are not shown as if they were: the page says what they are. */
export function asText(bytes: Buffer): string {
  if (bytes.length > SHOWN) return tooLarge(bytes.length);
  if (bytes.subarray(0, 8000).includes(0)) return `Binary file, ${bytes.length} bytes: not shown as text. (Content id ${blobHash(bytes).slice(0, 12)}.)\n`;
  return bytes.toString('utf8');
}
