// Ported as it was from the older Hub Review 0.13.8 (test/markdown-preview.test.ts): src/ui/markdown-preview.ts against a
// stand-in of VS Code's tab groups of its own (vi.mock), which opens the preview where the workbench would.
import { beforeEach, expect, it, vi } from 'vitest';
import type { Tab as EditorTab, TabGroup, Uri } from 'vscode';
import { isMarkdown, MarkdownPreview } from '../src/ui/markdown-preview.ts';

const rig = vi.hoisted(() => {
  class Custom {
    constructor(readonly uri: Uri, readonly viewType = 'vscode.markdown.preview.editor') {}
  }
  const source = { viewColumn: 1, tabs: [] as Tab[], activeTab: undefined as EditorTab | undefined };
  const side = { viewColumn: 2, tabs: [] as Tab[], activeTab: undefined as EditorTab | undefined };
  type Group = typeof source;
  type Tab = { input: Custom; group: Group; isPreview: boolean };
  const groups = {
    activeTabGroup: source, all: [source], onDidChangeTabs: () => ({ dispose() {} }),
    close: vi.fn(async (item: Tab | Group, preserve: boolean) => {
      expect(preserve).toBe(true);
      if ('tabs' in item) groups.all = groups.all.filter(g => g !== item);
      else item.group.tabs = item.group.tabs.filter(t => t !== item);
    }),
  };
  const open = vi.fn(async (command: string, uri: Uri, viewType: string, [column, options]: [number, { pinned: boolean; preserveFocus: boolean; activation: number }]) => {
    expect(command).toBe('_workbench.openWith');
    expect(options.preserveFocus).toBe(true);
    expect(options.activation).toBe(3);
    if (!groups.all.includes(side)) groups.all.push(side);
    if (!options.pinned) side.tabs = side.tabs.filter(t => !t.isPreview);
    side.tabs.push({ input: new Custom(uri, viewType), isPreview: !options.pinned, group: side });
  });
  const builtin = vi.fn(() => ({ packageJSON: { contributes: { customEditors: [{ viewType: 'vscode.markdown.preview.editor' }] } } }));
  return { Custom, source, side, groups, open, builtin };
});
vi.mock('vscode', () => ({
  TabInputCustom: rig.Custom, ViewColumn: { Beside: -2 }, window: { tabGroups: rig.groups },
  commands: { executeCommand: rig.open }, extensions: { getExtension: rig.builtin },
}));

const uri = (name: string) => ({ toString: () => 'file:///work/' + name }) as Uri;
beforeEach(() => {
  rig.groups.all = [rig.source];
  rig.groups.activeTabGroup = rig.source;
  rig.source.activeTab = undefined;
  rig.side.tabs = [];
  vi.clearAllMocks();
});

it('keeps the source tab identifiable across a split only while its tab and group are selected', async () => {
  const preview = new MarkdownPreview();
  const tab = rig.source.activeTab = {} as EditorTab;
  await preview.update(uri('README.md'));
  expect(preview.showsSource(tab)).toBe(true);
  rig.groups.activeTabGroup = rig.side;
  expect(preview.showsSource(tab)).toBe(false);
  rig.groups.activeTabGroup = rig.source;
  rig.source.activeTab = {} as EditorTab;
  expect(preview.showsSource(tab)).toBe(false);
  expect(preview.showsSource(rig.source.activeTab)).toBe(false);
});

it('recognizes both Markdown suffixes including mixed case', () => {
  expect(['README.md', 'doc.MARKDOWN', 'a.md.txt'].map(isMarkdown)).toEqual([true, true, false]);
});

it('reuses the side preview slot and removes its own empty group', async () => {
  const preview = new MarkdownPreview();
  await preview.update(uri('a.md'));
  await preview.update(uri('b.markdown'));
  expect(rig.open.mock.calls.map(([command, , , placement]) => [command, placement])).toEqual(
    [-2, 1].map(column => ['_workbench.openWith', [column, { preserveFocus: true, activation: 3, pinned: false }]]));
  expect(rig.side.tabs.map(t => t.input.uri.toString())).toEqual([uri('b.markdown').toString()]);
  await preview.update();
  expect(rig.groups.all).toEqual([rig.source]);
});

it('leaves a personal preview tab and its group intact', async () => {
  const preview = new MarkdownPreview();
  const personal = { input: new rig.Custom(uri('personal.md')), group: rig.side, isPreview: true };
  rig.groups.all.push(rig.side);
  rig.side.tabs.push(personal);
  await preview.update(uri('a.md'));
  await preview.update(uri('b.markdown'));
  expect(rig.side.tabs).toHaveLength(2);
  await preview.update(uri('personal.md'));
  await preview.update();
  expect(rig.side.tabs).toEqual([personal]);
  expect(rig.groups.all).toContain(rig.side);
});

it('keeps the side group when navigation replaces the source preview tab', async () => {
  const preview = new MarkdownPreview();
  const a = rig.source.activeTab = {} as EditorTab;
  await preview.update(uri('a.md'));
  rig.source.activeTab = {} as EditorTab;
  preview.sourceClosed([a], 'b.markdown');
  await Promise.resolve();
  await preview.update(uri('b.markdown'));
  expect(rig.groups.close).not.toHaveBeenCalledWith(rig.side, true);
  expect(rig.open.mock.lastCall?.[3][0]).toBe(1);
  expect(rig.side.tabs.map(t => t.input.uri.toString())).toEqual([uri('b.markdown').toString()]);
});

it('closing the source withdraws its owned preview and the empty group', async () => {
  const preview = new MarkdownPreview();
  const tab = rig.source.activeTab = {} as EditorTab;
  await preview.update(uri('a.md'));
  expect(rig.side.tabs).toHaveLength(1);
  rig.source.activeTab = undefined;
  preview.sourceClosed([tab]);
  await vi.waitFor(() => expect(rig.groups.all).toEqual([rig.source]));
});

it('withdraws a superseded preview request and omits the preview if the renderer is disabled', async () => {
  const preview = new MarkdownPreview();
  void preview.update(uri('a.md'), rig.source as unknown as TabGroup);
  await preview.update();
  expect(rig.open).not.toHaveBeenCalled();
  rig.builtin.mockReturnValueOnce({ packageJSON: { contributes: { customEditors: [] } } });
  await preview.update(uri('b.md'));
  expect(rig.open).not.toHaveBeenCalled();
});
