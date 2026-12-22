// The marks of the review as VS Code's own file decorations, a badge and a colour, in VS Code's
// Explorer: each file of the review with its mark (src/review/signs.ts), and every folder above
// one, however deep, with how many files under it wait, or `←` and `✓` when none does. Counts are
// hidden while the worktree is back with its agent.
// Nothing is carried up by VS Code: each folder is named and decorated by itself, so a folded folder
// shows what lies under it.

import fs from 'node:fs';
import * as vscode from 'vscode';
import { isBackWithAgent } from '../hub/facts.ts';
import type { Item } from '../hub/types.ts';
import { folderMarks } from '../review/files.ts';
import { fileOf, relOf, splitItem, type Place } from '../review/place.ts';
import { describe, folderSign, lookOf, type FolderCount } from '../review/signs.ts';

/** What the marks need of the review. */
export interface MarksModel {
  readonly place?: Place;
  readonly items: readonly Item[];
  find(rel: string): Item | undefined;
  /** A file with a reject of master's that waits to be sent. */
  rejectedUnsent?(rel: string): boolean;
}

/** The most files one change may name: the editor cuts a longer list short. */
const AT_ONCE = 250;

const isDir = (p: string): boolean => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

export class ReviewMarks implements vscode.FileDecorationProvider {
  private readonly changed = new vscode.EventEmitter<vscode.Uri[]>();
  readonly onDidChangeFileDecorations = this.changed.event;
  private readonly model: MarksModel;
  /** The files and folders named at the last change: one that is marked no longer is named once more, to lose its mark. */
  private named = new Map<string, vscode.Uri>();
  /** What lies under each folder, as at the last change. */
  private folders = new Map<string, FolderCount>();
  private backWithAgent = false;

  constructor(model: MarksModel) {
    this.model = model;
  }

  private rejected = (rel: string): boolean => this.model.rejectedUnsent?.(rel) ?? false;

  /** Says which files' and folders' marks may have changed, by name, in batches the editor takes whole. */
  refresh(): void {
    const place = this.model.place;
    const now = new Map<string, vscode.Uri>();
    this.folders = place ? folderMarks(this.model.items, this.rejected) : new Map();
    this.backWithAgent = isBackWithAgent(this.model.items);
    if (place) {
      const name = (rel: string) => {
        const uri = vscode.Uri.file(fileOf(place, rel));
        now.set(uri.toString(), uri);
      };
      for (const i of this.model.items) name(splitItem(i.item).rel);
      for (const folder of this.folders.keys()) if (folder) name(folder);
    }
    const all = [...new Map([...this.named, ...now]).values()];
    this.named = now;
    for (let i = 0; i < all.length; i += AT_ONCE) this.changed.fire(all.slice(i, i + AT_ONCE));
  }

  provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
    const place = this.model.place;
    if (!place || uri.scheme !== 'file') return undefined;
    // (The window may name the worktree through a link, or show a folder inside it: the file is found either way.)
    const rel = relOf(place, uri.fsPath);
    if (rel === undefined) return undefined;
    const item = this.model.find(rel);
    const folder = this.folders.get(rel);
    // (A deleted file's path may be a folder on disk now: the disk tells which one is asked for.)
    if (folder && (!item || isDir(uri.fsPath))) {
      const sign = folderSign(folder, this.backWithAgent);
      return sign && { badge: sign.badge, color: new vscode.ThemeColor(sign.color), tooltip: `Cortex Review: ${sign.says}`, propagate: false };
    }
    if (!item) return undefined;
    const local = { rejected: this.rejected(rel) };
    const look = lookOf(item, local);
    if (!look) return undefined;
    return {
      badge: look.badge,
      color: new vscode.ThemeColor(look.color),
      tooltip: `Cortex Review: ${describe(item, local).split('\n').slice(1).join('. ')}`,
      propagate: false,
    };
  }
}
