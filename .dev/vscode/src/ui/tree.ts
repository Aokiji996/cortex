// The view: every changed code file of this window's worktree that the hub lists, in their folders
// as VS Code's Explorer shows them (folders that hold nothing but one folder in one row, when the
// Explorer does so). A file's mark is its row's icon; behind the name stands only what the icon
// does not say, and the whole sentence is the row's tooltip. A folder says how many files under it
// wait, or, when none does, that one is back with the agent or that all are approved. Counts are
// hidden while the worktree is back with its agent.

import * as vscode from 'vscode';
import { isBackWithAgent } from '../hub/facts.ts';
import type { Item } from '../hub/types.ts';
import { folderMarks, folderTree, parentOf, rowOfFolder, type Folder } from '../review/files.ts';
import { splitItem } from '../review/place.ts';
import { describe, folderSign, lookOf, shortRow, type Look } from '../review/signs.ts';

export type Node =
  /** A folder, or several that hold nothing but one another, in one row: `folder` is the innermost, `top` the outermost. */
  | { type: 'folder'; folder: Folder; top: string; label: string }
  | { type: 'file'; item: Item; rel: string };

/** What the tree needs of the review. */
export interface TreeModel {
  readonly place?: { project: string; worktree: string };
  readonly items: readonly Item[];
  /** Master's comments and rejects on a file that wait to be sent. */
  unsentOf?(rel: string): ReadonlyArray<{ kind?: string }>;
}

/** A state's look as an icon of VS Code's own, in its colour. */
export const iconOf = (look: Look): vscode.ThemeIcon => new vscode.ThemeIcon(look.icon, new vscode.ThemeColor(look.color));

/** Does the Explorer show folders that hold nothing but one folder in one row? The tree does as the Explorer does. */
const compact = (): boolean => vscode.workspace.getConfiguration('explorer').get<boolean>('compactFolders', true);

const nameOf = (rel: string): string => rel.slice(rel.lastIndexOf('/') + 1);

export class ReviewTree implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly model: TreeModel;
  /** The folders of the files: built again only when the names change. */
  private built?: { names: string; tree: Folder };

  constructor(model: TreeModel) {
    this.model = model;
  }

  refresh(): void {
    this.changed.fire();
  }

  private byRel(): Map<string, Item> {
    return new Map(this.model.items.map((i) => [splitItem(i.item).rel, i]));
  }

  /** The folders that hold the files of the review. */
  folders(): Folder {
    const rels = this.model.items.map((i) => splitItem(i.item).rel);
    const names = rels.join('\0');
    if (this.built?.names !== names) this.built = { names, tree: folderTree(rels) };
    return this.built.tree;
  }

  private inFolder(folder: Folder): Node[] {
    const byRel = this.byRel();
    const tree = this.folders();
    return [
      ...folder.folders.map((f): Node => ({ type: 'folder', ...rowOfFolder(tree, f.path, compact())! })),
      ...folder.files.flatMap((rel): Node[] => {
        const item = byRel.get(rel);
        return item ? [{ type: 'file', item, rel }] : [];
      }),
    ];
  }

  /** The row of a file, as the view has it now. */
  nodeOf(rel: string): Node | undefined {
    const item = this.byRel().get(rel);
    return item && { type: 'file', item, rel };
  }

  getChildren(node?: Node): Node[] {
    if (!this.model.place) return [];
    if (!node) return this.inFolder(this.folders());
    return node.type === 'folder' ? this.inFolder(node.folder) : [];
  }

  /** (For the view to show a file it is asked to reveal.) */
  getParent(node: Node): Node | undefined {
    const row = rowOfFolder(this.folders(), parentOf(node.type === 'folder' ? node.top : node.rel), compact());
    return row && { type: 'folder', ...row };
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.type === 'folder') {
      const rejected = (rel: string) => (this.model.unsentOf?.(rel) ?? []).some((u) => u.kind === 'reject');
      const count = folderMarks(this.model.items, rejected).get(node.folder.path);
      const n = count?.waiting ?? 0;
      const sign = folderSign(count, isBackWithAgent(this.model.items));
      const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);
      item.id = `folder ${node.folder.path}`;
      // (A folder where none waits shows its mark as its icon: back with the agent, or all approved.)
      item.iconPath = !n && sign ? iconOf(sign) : vscode.ThemeIcon.Folder;
      item.description = sign?.description ?? '';
      item.tooltip = `${node.folder.path}/${sign ? `\n${sign.says}` : ''}`;
      // (A folder that holds waiting files offers Approve All in This Folder.)
      item.contextValue = n ? 'folder-waiting' : 'folder';
      return item;
    }
    const { item: it, rel } = node;
    const item = new vscode.TreeItem(nameOf(rel), vscode.TreeItemCollapsibleState.None);
    item.id = `file ${rel}`;
    const own = this.model.unsentOf?.(rel) ?? [];
    const local = { unsent: own.filter((u) => u.kind !== 'reject').length, rejected: own.some((u) => u.kind === 'reject') };
    const look = lookOf(it, local);
    item.iconPath = look ? iconOf(look) : vscode.ThemeIcon.File;
    item.description = shortRow(it, local);
    item.tooltip = describe(it, local);
    item.contextValue = `item-${it.state}`;
    item.command = { command: 'hubReview.openItem', title: 'Open the Changes', arguments: [rel] };
    return item;
  }
}
