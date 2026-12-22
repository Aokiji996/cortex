// The file in front, as the keys left it: whether it came without the keyboard. A file
// brought by a key comes without the keyboard when master went elsewhere since the key
// (src/review/elsewhere.ts); the status bar then offers to put the keyboard in it. That ends when
// the keyboard reaches it (a click in it, the status bar's offer, a key pressed in it) or another
// file is brought. No VS Code here.

export class ReviewFront {
  /** The file that came without the keyboard, and why; undefined when none did. */
  private quietFile?: { rel: string; why: string };

  /** A file was brought to the front: with the keyboard, or without it and why. */
  brought(rel: string, withoutKeyboard?: string): void {
    this.quietFile = withoutKeyboard ? { rel, why: withoutKeyboard } : undefined;
  }

  /** The file in front that came without the keyboard; undefined when none did. */
  get quiet(): string | undefined {
    return this.quietFile?.rel;
  }

  /** Why it came without the keyboard. */
  get why(): string | undefined {
    return this.quietFile?.why;
  }

  /** The keyboard reached this file: it is no longer without it. */
  focused(rel: string | undefined): void {
    if (rel !== undefined && this.quietFile?.rel === rel) this.quietFile = undefined;
  }

  /** The file in front is now this one (or none): a quiet file no longer in front is forgotten. */
  inFront(rel: string | undefined): void {
    if (this.quietFile && this.quietFile.rel !== rel) this.quietFile = undefined;
  }

  reset(): void {
    this.quietFile = undefined;
  }
}
