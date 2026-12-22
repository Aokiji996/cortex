// The status bar's one item of the review, `hubReview.keys`: while a page of the review
// is in front it names the keys, and a click opens Keyboard Shortcuts on this extension's keys.
// When a key brought the next file without the keyboard, it says so, and a click puts the
// keyboard in that file. Hidden otherwise.

import * as vscode from 'vscode';
import { keysLine, KEYS_WHERE, type KeysView } from '../review/keys.ts';

export const EXTENSION_ID = 'cortex.hub-review';

/** What the item shows: the keys for the page in front, or the file that came without the keyboard; undefined hides it. */
export type KeysShown = { view: KeysView } | { quiet: string } | undefined;

export class KeysStatus implements vscode.Disposable {
  readonly item: vscode.StatusBarItem;
  private shown = '';

  constructor() {
    this.item = vscode.window.createStatusBarItem('hubReview.keys', vscode.StatusBarAlignment.Left, 49);
    this.item.name = 'Cortex Review: Keys';
  }

  show(what: KeysShown): void {
    const key = JSON.stringify(what ?? null);
    if (key === this.shown) return;
    this.shown = key;
    if (!what) return this.item.hide();
    if ('quiet' in what) {
      this.item.text = `$(keyboard) ${what.quiet} is in front without the keyboard: click here to review it`;
      this.item.tooltip = 'Click to put the keyboard in this file, so that the keys of the review act on it.';
      this.item.command = { command: 'hubReview.focusInFront', title: 'Put the keyboard in the file in front' };
    } else {
      this.item.text = `$(keyboard) ${keysLine(what.view)}`;
      this.item.tooltip = KEYS_WHERE;
      this.item.command = { command: 'workbench.action.openGlobalKeybindings', title: 'Keyboard Shortcuts', arguments: [`@ext:${EXTENSION_ID}`] };
    }
    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
  }
}
