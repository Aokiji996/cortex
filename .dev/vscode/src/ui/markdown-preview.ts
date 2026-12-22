// VS Code's own rendered preview of a Markdown file of the review, beside its page.
// Ported as it was from the older Hub Review 0.13.8 (src/ui/markdown-preview.ts).
//
// The preview opens in a second column without taking the keyboard: the page of the review stays
// in front with the keys. The next Markdown file reuses the preview's place; a file that is no
// Markdown closes the preview and the column it made. A preview master opened himself is never
// closed. The preview is of the file on disk, so it follows an agent's edits.
//
// A visible editor in a side group need not activate that group. `vscode.openWith` forwards
// preserveFocus but drops activation, and opening in a numbered group can make that group active
// while the page still has the keyboard, so the workbench command behind it is called with
// activation PRESERVE.

import * as vscode from 'vscode';

const EDITOR = 'vscode.markdown.preview.editor';
/** The workbench's EditorActivation.PRESERVE. */
const PRESERVE_GROUP = 3;

export const isMarkdown = (file: string): boolean => /\.(md|markdown)$/i.test(file);

export class MarkdownPreview {
  /** The preview tab this opened, and the group it made for it. */
  private owned?: vscode.Tab;
  private createdGroup?: vscode.TabGroup;
  /** What is wanted now: the file to preview beside the tab of its page; undefined: no preview. */
  private desired?: { uri: vscode.Uri; source: vscode.TabGroup; tab?: vscode.Tab };
  private work: Promise<void> = Promise.resolve();

  isPreview(tab: vscode.Tab): boolean {
    return tab.input instanceof vscode.TabInputCustom && tab.input.viewType === EDITOR;
  }

  /** Tabs were closed: when the page the preview stands beside was among them, the preview goes too (save when the next file is Markdown as well). */
  sourceClosed(tabs: readonly vscode.Tab[], movingTo?: string): void {
    const source = this.desired?.tab;
    if (!source || !tabs.includes(source)) return;
    if (movingTo && isMarkdown(movingTo)) return;
    void this.update();
  }

  /** Is this tab, in front of its group, the page the preview stands beside? */
  showsSource(tab: vscode.Tab): boolean {
    const next = this.desired;
    return next?.tab === tab && next.source === vscode.window.tabGroups.activeTabGroup && next.source.activeTab === tab;
  }

  /** The preview of `uri` beside the tab in front of `source`; with no `uri`, the preview this opened is closed. */
  update(uri?: vscode.Uri, source: vscode.TabGroup = vscode.window.tabGroups.activeTabGroup): Promise<void> {
    if (this.desired?.uri.toString() === uri?.toString() && (!uri || (this.desired?.source === source && this.desired.tab === source.activeTab))) return this.work;
    const next = (this.desired = uri ? { uri, source, tab: source.activeTab } : undefined);
    this.work = this.work
      .then(async () => {
        if (next !== this.desired) return;
        if (!next) return this.closeOwned();
        const groups = vscode.window.tabGroups;
        if (groups.activeTabGroup !== next.source || next.source.activeTab !== next.tab) return;
        const builtin = vscode.extensions.getExtension('vscode.markdown-language-features');
        if (!builtin?.packageJSON?.contributes?.customEditors?.some((editor: { viewType: string }) => editor.viewType === EDITOR)) return this.closeOwned();
        const before = new Set(groups.all.flatMap((g) => g.tabs));
        const old = this.owned && before.has(this.owned) ? this.owned : undefined;
        const matches = (t: vscode.Tab) => t.input instanceof vscode.TabInputCustom && t.input.viewType === EDITOR && t.input.uri.toString() === next.uri.toString();
        if ([...before].some(matches)) {
          // A preview of it stands already (master's own, or this one's): none is opened.
          if (!old || !matches(old)) await this.closeOwned();
          return;
        }
        const existing = new Set(groups.all);
        const beside = old && old.group !== next.source ? old.group.viewColumn : vscode.ViewColumn.Beside;
        // When another editor holds a preview slot there, opening pinned leaves that tab as it is.
        const otherPreview = [...before].some((t) => t !== old && t.group !== next.source && t.isPreview);
        // (The workbench may publish its tab after the command returned.)
        const findOpened = () =>
          groups.all
            .flatMap((g) => g.tabs)
            .find((t) => !before.has(t) && matches(t));
        let observe!: (tab?: vscode.Tab) => void;
        const appeared = new Promise<vscode.Tab | undefined>((resolve) => (observe = resolve));
        const changes = groups.onDidChangeTabs((e) => {
          const tab = e.opened?.find((t) => !before.has(t) && matches(t));
          if (tab) observe(tab);
        });
        let opened: vscode.Tab | undefined;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          // The workbench command behind vscode.openWith: its group is a column counted from 0, and Beside stays Beside.
          const column = beside === vscode.ViewColumn.Beside ? beside : beside - 1;
          await vscode.commands.executeCommand('_workbench.openWith', next.uri, EDITOR, [column, { activation: PRESERVE_GROUP, preserveFocus: true, pinned: otherPreview }]);
          timeout = setTimeout(() => observe(), 2000);
          opened = findOpened() ?? (await appeared);
        } finally {
          changes.dispose();
          clearTimeout(timeout);
        }
        if (opened) {
          this.owned = opened;
          if (!existing.has(opened.group)) this.createdGroup = opened.group;
        }
        if (old && old !== opened && groups.all.some((g) => g.tabs.includes(old))) await groups.close(old, true);
      })
      .catch(() => {}); // Markdown support that is off or missing leaves the page alone.
    return this.work;
  }

  private async closeOwned(): Promise<void> {
    const groups = vscode.window.tabGroups;
    const tab = this.owned;
    const group = this.createdGroup;
    this.owned = this.createdGroup = undefined;
    if (tab && groups.all.some((g) => g.tabs.includes(tab))) await groups.close(tab, true);
    if (group && groups.all.includes(group) && !group.tabs.length) await groups.close(group, true);
  }
}
