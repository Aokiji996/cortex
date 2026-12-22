// The keys of the review: plain letters, bound while a page of the review has the keyboard, and the
// same letters with Alt. An input method that composes what is typed (pinyin, in its Chinese mode)
// takes a plain letter before VS Code sees it; a key with Alt comes through in either mode.
//
// A letter is also what master types. So every key is bound under one rule (KEYS_WHEN, written into
// package.json for each of them): this window's review has a page in front, the keyboard is in its
// text, and that text is a page of the review (scheme `hub-review`, read-only), not a comment box,
// the command list, the terminal or a view. Anywhere else the letter is a letter: a read-only file
// of master's own is no page of the review.

export const KEYS = { approve: 'a', reject: 'r', next: 'j', previous: 'k', mode: 'h', send: 's' } as const;

/** The rule each key is bound under, in package.json. */
export const KEYS_WHEN =
  "hubReview.reviewKeys && editorTextFocus && resourceScheme == 'hub-review' && !commentEditorFocused && !inQuickOpen && !terminalFocus && focusedView == ''";

/**
 * Alt+A and Alt+E with lines selected: Alt+A opens a new comment box on them as Approve,
 * Alt+E as Explain. Alt+A with nothing selected approves the file in front; Alt+E with nothing
 * selected is no key of the review.
 */
export const LINES_WHEN = `${KEYS_WHEN} && editorHasSelection`;
export const NO_LINES_WHEN = `${KEYS_WHEN} && !editorHasSelection`;

/** What `h` switches the page in front to: `diff` while the diff is shown, `now` while the file now is; '' for a file that has no diff. */
export type KeysView = 'diff' | 'now' | '';

/** What the status bar says while a page of the review is in front. */
export function keysLine(view: KeysView): string {
  const always = `${KEYS.approve} approve · ${KEYS.reject} reject · ${KEYS.next} next · ${KEYS.previous} previous`;
  const mode = view === 'diff' ? ` · ${KEYS.mode} file now` : view === 'now' ? ` · ${KEYS.mode} the diff` : '';
  return `${always}${mode} · ${KEYS.send} send`;
}

/** Where they work, said under the pointer. */
export const KEYS_WHERE = [
  'The keys of the review: a approves the file in front (held until your Send), r rejects it (not sent until your Send), j and k go to the next and the previous file that waits for you, h switches the file in front between its diff and the file as it is now, s sends the feedback of this worktree and closes the window when nothing of it is left.',
  'They work while a page of the review has the keyboard: the diff or the file now, opened from the view. In a comment box, the command list, a search, a view or the terminal, and in a file of your own, a letter is a letter.',
  'Alt+A, Alt+R, Alt+J, Alt+K, Alt+H and Alt+S do the same as the letters. With lines selected, Alt+A opens a comment box on them to approve those lines alone, and Alt+E one to ask for them to be explained. In a Chinese input mode a letter goes to the input method and decides nothing: use the Alt keys, or press Escape when a stray letter opened its candidate window.',
  'Two quick presses each decide; a key held down decides once. Click to see or change them in Keyboard Shortcuts.',
].join('\n\n');
