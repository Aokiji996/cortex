// A stand-in for the `vscode` module, for the unit tests of the VS Code side (vitest.config.mts
// maps `vscode` here). It is no VS Code: it keeps what the extension registers and does, and plays
// the editor's part where the tests need it: a page is opened by reading it through the
// registered file system (stat, then readFile), as VS Code does; the tab in front is the last
// document shown or diff opened, and the tabs are those opened and not closed. The real VS Code is
// test/host's.

/* eslint-disable @typescript-eslint/no-explicit-any */

type Listener<T> = (e: T) => unknown;

export class EventEmitter<T> {
  private listeners = new Set<Listener<T>>();
  event = (fn: Listener<T>) => {
    this.listeners.add(fn);
    return { dispose: () => void this.listeners.delete(fn) };
  };
  fire(e: T): void {
    for (const fn of [...this.listeners]) fn(e);
  }
  dispose(): void {
    this.listeners.clear();
  }
}

export class Disposable {
  private fn: () => void;
  constructor(fn: () => void) {
    this.fn = fn;
  }
  static from(...items: Array<{ dispose(): unknown }>): Disposable {
    return new Disposable(() => items.forEach((i) => i.dispose()));
  }
  dispose(): void {
    this.fn();
  }
}

export class Uri {
  readonly scheme: string;
  readonly authority: string;
  readonly path: string;
  readonly query: string;
  readonly fragment: string;
  private constructor(scheme: string, path: string, query = '', authority = '') {
    this.scheme = scheme;
    this.path = path;
    this.query = query;
    this.authority = authority;
    this.fragment = '';
  }
  static from(c: { scheme: string; path?: string; query?: string; authority?: string }): Uri {
    return new Uri(c.scheme, c.path ?? '', c.query ?? '', c.authority ?? '');
  }
  static file(p: string): Uri {
    return new Uri('file', p);
  }
  static parse(s: string): Uri {
    const u = new URL(s);
    return new Uri(u.protocol.slice(0, -1), decodeURIComponent(u.pathname), u.search.slice(1), u.host);
  }
  get fsPath(): string {
    return this.path;
  }
  toString(): string {
    return `${this.scheme}:${this.authority ? `//${this.authority}` : ''}${this.path}${this.query ? `?${this.query}` : ''}`;
  }
}

export class Position {
  constructor(
    readonly line: number,
    readonly character: number,
  ) {}
}
export class Range {
  readonly start: Position;
  readonly end: Position;
  constructor(sl: number, sc: number, el: number, ec: number) {
    this.start = new Position(sl, sc);
    this.end = new Position(el, ec);
  }
}
export class Location {
  constructor(
    readonly uri: Uri,
    readonly range: Range,
  ) {}
}
export class Hover {
  constructor(
    readonly contents: unknown[],
    readonly range?: Range,
  ) {}
}
export class SymbolInformation {
  constructor(
    readonly name: string,
    readonly kind: number,
    readonly containerName: string,
    readonly location: Location,
  ) {}
}
export class MarkdownString {
  constructor(readonly value = '') {}
}
export class ThemeColor {
  constructor(readonly id: string) {}
}
export class ThemeIcon {
  static readonly File = new ThemeIcon('file');
  static readonly Folder = new ThemeIcon('folder');
  constructor(
    readonly id: string,
    readonly color?: ThemeColor,
  ) {}
}
export enum TreeItemCollapsibleState {
  None = 0,
  Collapsed = 1,
  Expanded = 2,
}
export class TreeItem {
  id?: string;
  iconPath?: unknown;
  description?: string;
  tooltip?: string;
  contextValue?: string;
  command?: { command: string; title: string; arguments?: unknown[] };
  resourceUri?: Uri;
  constructor(
    readonly label: string,
    readonly collapsibleState = TreeItemCollapsibleState.None,
  ) {}
}
export enum FileType {
  File = 1,
  Directory = 2,
}
export enum FileChangeType {
  Changed = 1,
  Created = 2,
  Deleted = 3,
}
export class FileSystemError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
  static NoPermissions(m?: string) {
    return new FileSystemError(m ?? 'no permissions', 'NoPermissions');
  }
  static Unavailable(m?: string) {
    return new FileSystemError(m ?? 'unavailable', 'Unavailable');
  }
}
export enum CommentMode {
  Editing = 0,
  Preview = 1,
}
export enum CommentThreadCollapsibleState {
  Collapsed = 0,
  Expanded = 1,
}
export enum ProgressLocation {
  Notification = 15,
}
export enum ConfigurationTarget {
  Global = 1,
}
export class TabInputText {
  constructor(readonly uri: Uri) {}
}
export class TabInputTextDiff {
  constructor(
    readonly original: Uri,
    readonly modified: Uri,
  ) {}
}
export class TabInputCustom {
  constructor(
    readonly uri: Uri,
    readonly viewType: string,
  ) {}
}
export enum ViewColumn {
  Active = -1,
  Beside = -2,
  One = 1,
  Two = 2,
}
export enum StatusBarAlignment {
  Left = 1,
  Right = 2,
}
export enum TextEditorSelectionChangeKind {
  Keyboard = 1,
  Mouse = 2,
  Command = 3,
}

/** A tab as the stand-in keeps it: what it shows, its group, and whether it is a preview tab. */
export interface StubTab {
  input: unknown;
  group: StubGroup;
  isPreview: boolean;
  label: string;
}
export interface StubGroup {
  viewColumn: number;
  readonly tabs: StubTab[];
  readonly activeTab: StubTab | undefined;
}

// ---- what the extension registers, and what the editor holds ------------------------------

export interface Doc {
  uri: Uri;
  text: string;
  languageId: string;
  lineCount: number;
  getText(): string;
}
export interface StubThread {
  uri: Uri;
  range?: Range;
  comments: any[];
  canReply?: boolean;
  label?: string;
  contextValue?: string;
  collapsibleState?: CommentThreadCollapsibleState;
  disposed: boolean;
  dispose(): void;
}

const fresh = () => ({
  commands: new Map<string, (...args: any[]) => unknown>(),
  /** Every command run through executeCommand that is not the extension's own, with its arguments. */
  executed: [] as Array<{ id: string; args: unknown[] }>,
  contexts: new Map<string, unknown>(),
  config: new Map<string, unknown>(),
  configChanged: new EventEmitter<{ affectsConfiguration(s: string): boolean }>(),
  fileSystems: new Map<string, any>(),
  decorations: [] as any[],
  uriHandlers: [] as any[],
  treeViews: new Map<string, any>(),
  controllers: [] as any[],
  threads: [] as StubThread[],
  docs: [] as Doc[],
  activeTab: undefined as StubTab | undefined,
  /** The tabs of the editor's first group, in the order they were opened. */
  tabs: [] as StubTab[],
  /** The groups beside the first one (a Markdown preview's), with their tabs. */
  sideGroups: [] as Array<{ viewColumn: number; tabs: StubTab[]; activeTab: StubTab | undefined }>,
  tabsChanged: new EventEmitter<{ opened: StubTab[]; closed: StubTab[]; changed: StubTab[] }>(),
  groupsChanged: new EventEmitter<{ opened: unknown[]; closed: Array<{ tabs: StubTab[] }>; changed: unknown[] }>(),
  /** Every page shown, with the options it was shown with. */
  shown: [] as Array<{ uri: Uri; options: any }>,
  statusItems: new Map<string, any>(),
  textChanged: new EventEmitter<{ document: any; contentChanges: Array<{ text: string; rangeLength: number }> }>(),
  selectionChanged: new EventEmitter<any>(),
  /** Whether VS Code's own Markdown extension, with its preview editor, is there. */
  markdownBuiltin: true,
  activeEditorChanged: new EventEmitter<unknown>(),
  docClosed: new EventEmitter<Doc>(),
  docOpened: new EventEmitter<Doc>(),
  windowState: new EventEmitter<{ focused: boolean }>(),
  foldersChanged: new EventEmitter<unknown>(),
  workspaceFolders: [] as Array<{ uri: Uri; name: string; index: number }>,
  messages: [] as Array<{ kind: 'info' | 'warning' | 'error' | 'status'; text: string }>,
  clipboard: '',
  /** The text editor with the keyboard: its document and selection (lines from 0, as VS Code counts). */
  editor: undefined as { document: { uri: Uri }; selection: { start: Position; end: Position; isEmpty: boolean } } | undefined,
  /** Modal dialogs shown: the question, its detail and its buttons. */
  dialogs: [] as Array<{ text: string; detail?: string; items: string[] }>,
  /** What master answers a modal dialog: the button pressed, or undefined to leave it. */
  answer: undefined as ((dialog: { text: string; detail?: string; items: string[] }) => string | undefined) | undefined,
  debugging: false,
  tasksRunning: 0,
  terminals: [] as Array<{ name: string; processId: Promise<number | undefined>; exitStatus?: unknown }>,
});

export const stub = {
  ...fresh(),
  reset(): void {
    Object.assign(stub, fresh());
  },
  /** A page read through its file system, as VS Code reads it: stat, then readFile. */
  async read(uri: Uri): Promise<string> {
    const fsp = stub.fileSystems.get(uri.scheme);
    if (!fsp) throw new Error(`no file system for ${uri.scheme}`);
    await fsp.stat(uri);
    const bytes: Uint8Array = await fsp.readFile(uri);
    let text = Buffer.from(bytes).toString('utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
  },
  /** Reads a page (again), as the editor does when its file system says it changed. */
  async open(uri: Uri): Promise<Doc> {
    const text = await stub.read(uri);
    let doc = stub.docs.find((d) => d.uri.toString() === uri.toString());
    if (doc) Object.assign(doc, { text, lineCount: text.split('\n').length });
    else {
      doc = { uri, text, languageId: 'plaintext', lineCount: text.split('\n').length, getText: () => doc!.text };
      stub.docs.push(doc);
      stub.docOpened.fire(doc);
    }
    return doc;
  },
  /** A document as the editor gives it: the one open already, else read now. */
  async doc(uri: Uri): Promise<Doc> {
    return stub.docs.find((d) => d.uri.toString() === uri.toString()) ?? stub.open(uri);
  },
  front(input: unknown): void {
    const key = tabKey(input);
    let tab = stub.tabs.find((t) => tabKey(t.input) === key);
    const opened: StubTab[] = [];
    if (!tab) {
      stub.tabs.push((tab = { input, group: mainGroup, isPreview: true, label: labelOf(input) }));
      opened.push(tab);
    }
    stub.activeTab = tab;
    stub.tabsChanged.fire({ opened, closed: [], changed: [] });
    stub.activeEditorChanged.fire({});
  },
  /** Master typed into a document (a comment box: scheme `comment`). */
  type(uri: Uri, text: string, change = text): void {
    stub.textChanged.fire({ document: { uri, getText: () => text, isDirty: true }, contentChanges: [{ text: change, rangeLength: 0 }] });
  },
  /** Closes every page, as the editor does when its tabs are closed. */
  closeAll(): void {
    const docs = stub.docs;
    stub.docs = [];
    stub.activeTab = undefined;
    stub.tabs = [];
    for (const d of docs) stub.docClosed.fire(d);
  },
  setConfig(key: string, value: unknown): void {
    stub.config.set(key, value);
    stub.configChanged.fire({ affectsConfiguration: (s: string) => key === s || key.startsWith(s + '.') });
  },
  said(kind?: 'info' | 'warning' | 'error' | 'status'): string[] {
    return stub.messages.filter((m) => !kind || m.kind === kind).map((m) => m.text);
  },
};

const disposable = () => new Disposable(() => {});

/** What a tab shows, to find the tab already open on it. */
const tabKey = (input: unknown): string =>
  input instanceof TabInputTextDiff ? `diff ${input.original} ${input.modified}` : input instanceof TabInputText ? `text ${input.uri}` : String(input);
const labelOf = (input: unknown): string => {
  const uri = input instanceof TabInputTextDiff ? input.modified : input instanceof TabInputText || input instanceof TabInputCustom ? input.uri : undefined;
  return uri ? uri.path.slice(uri.path.lastIndexOf('/') + 1) : '';
};

/** The editor's first group: the tabs the tests open. One object, as VS Code's group is. */
const mainGroup: StubGroup = {
  viewColumn: 1,
  get tabs() {
    return stub.tabs;
  },
  get activeTab() {
    return stub.activeTab;
  },
};

export const workspace = {
  get workspaceFolders() {
    return stub.workspaceFolders.length ? stub.workspaceFolders : undefined;
  },
  get textDocuments() {
    return stub.docs;
  },
  getConfiguration(section: string) {
    return {
      get<T>(key: string, fallback?: T): T {
        const k = `${section}.${key}`;
        return (stub.config.has(k) ? stub.config.get(k) : fallback) as T;
      },
      update: async (key: string, value: unknown) => stub.setConfig(`${section}.${key}`, value),
    };
  },
  onDidChangeConfiguration: (fn: Listener<any>) => stub.configChanged.event(fn),
  onDidChangeWorkspaceFolders: (fn: Listener<any>) => stub.foldersChanged.event(fn),
  onDidCloseTextDocument: (fn: Listener<Doc>) => stub.docClosed.event(fn),
  onDidChangeTextDocument: (fn: Listener<any>) => stub.textChanged.event(fn),
  onDidOpenTextDocument: (fn: Listener<Doc>) => stub.docOpened.event(fn),
  registerFileSystemProvider(scheme: string, provider: any) {
    stub.fileSystems.set(scheme, provider);
    return new Disposable(() => stub.fileSystems.delete(scheme));
  },
  openTextDocument: (uri: Uri) => (stub.fileSystems.has(uri.scheme) ? stub.doc(uri) : Promise.reject(new Error(`cannot open ${uri}`))),
};

export const window = {
  tabGroups: {
    get activeTabGroup() {
      return mainGroup;
    },
    get all() {
      return [mainGroup, ...stub.sideGroups];
    },
    /** Closes tabs, or a side group, as VS Code does; a tab no longer open is an error, as in VS Code. */
    async close(what: any) {
      const list = Array.isArray(what) ? what : [what];
      const closed: StubTab[] = [];
      for (const t of list) {
        if (!('input' in t)) {
          stub.sideGroups = stub.sideGroups.filter((g) => g !== t);
          stub.groupsChanged.fire({ opened: [], closed: [t], changed: [] });
          continue;
        }
        if (stub.tabs.includes(t)) {
          stub.tabs = stub.tabs.filter((x) => x !== t);
          if (stub.activeTab === t) stub.activeTab = stub.tabs.at(-1);
        } else {
          const g = stub.sideGroups.find((x) => x.tabs.includes(t));
          if (!g) throw new Error('Tab close: Invalid tab not found!');
          g.tabs = g.tabs.filter((x) => x !== t);
          if (g.activeTab === t) g.activeTab = g.tabs.at(-1);
        }
        closed.push(t);
      }
      stub.tabsChanged.fire({ opened: [], closed, changed: [] });
      return true;
    },
    onDidChangeTabs: (fn: Listener<any>) => stub.tabsChanged.event(fn),
    onDidChangeTabGroups: (fn: Listener<any>) => stub.groupsChanged.event(fn),
  },
  state: { focused: true },
  onDidChangeActiveTextEditor: (fn: Listener<any>) => stub.activeEditorChanged.event(fn),
  onDidChangeTextEditorSelection: (fn: Listener<any>) => stub.selectionChanged.event(fn),
  createStatusBarItem(id: string) {
    const item = { id, name: '', text: '', tooltip: undefined as unknown, command: undefined as unknown, visible: false, show: () => void (item.visible = true), hide: () => void (item.visible = false), dispose: () => void stub.statusItems.delete(id) };
    stub.statusItems.set(id, item);
    return item;
  },
  onDidChangeWindowState: (fn: Listener<{ focused: boolean }>) => stub.windowState.event(fn),
  createTreeView(id: string, o: { treeDataProvider: any; canSelectMany?: boolean }) {
    const view = { id, provider: o.treeDataProvider, options: o, title: '', description: undefined as string | undefined, message: undefined as string | undefined, badge: undefined as unknown, visible: true, revealed: [] as unknown[], reveal: async (n: unknown) => void view.revealed.push(n), dispose() {} };
    stub.treeViews.set(id, view);
    return view;
  },
  registerFileDecorationProvider(p: any) {
    stub.decorations.push(p);
    return disposable();
  },
  registerUriHandler(h: any) {
    stub.uriHandlers.push(h);
    return disposable();
  },
  async showTextDocument(what: Uri | Doc, options?: unknown) {
    const uri = what instanceof Uri ? what : what.uri;
    const doc = await stub.doc(uri);
    stub.shown.push({ uri, options });
    stub.front(new TabInputText(uri));
    return { document: doc };
  },
  get activeTextEditor() {
    return stub.editor;
  },
  get terminals() {
    return stub.terminals;
  },
  /** A notice; with `{modal: true}` a dialog, kept in `stub.dialogs`, whose answer the test gives in `stub.answer`. */
  showInformationMessage: async (text: string, ...rest: any[]) => {
    const options = rest[0] && typeof rest[0] === 'object' ? rest[0] : undefined;
    if (options?.modal) {
      const dialog = { text, detail: options.detail, items: rest.filter((x) => typeof x === 'string') };
      stub.dialogs.push(dialog);
      return stub.answer?.(dialog);
    }
    stub.messages.push({ kind: 'info', text });
    return undefined;
  },
  /** A warning; with `{modal: true}` a dialog whose answer the test gives in `stub.answer`. */
  showWarningMessage: async (text: string, ...rest: any[]) => {
    const options = rest[0] && typeof rest[0] === 'object' ? rest[0] : undefined;
    const items = rest.filter((x) => typeof x === 'string');
    if (options?.modal) {
      const dialog = { text, detail: options.detail, items };
      stub.dialogs.push(dialog);
      return stub.answer?.(dialog);
    }
    stub.messages.push({ kind: 'warning', text });
    return undefined;
  },
  showErrorMessage: async (text: string) => void stub.messages.push({ kind: 'error', text }),
  setStatusBarMessage: (text: string) => (stub.messages.push({ kind: 'status', text }), disposable()),
  showInputBox: async () => undefined,
  showQuickPick: async () => undefined,
};

export const debug = {
  get activeDebugSession() {
    return stub.debugging ? { name: 'debug' } : undefined;
  },
};

export const tasks = {
  get taskExecutions() {
    return Array.from({ length: stub.tasksRunning }, () => ({}));
  },
};

export const commands = {
  registerCommand(id: string, fn: (...args: any[]) => unknown) {
    stub.commands.set(id, fn);
    return new Disposable(() => stub.commands.delete(id));
  },
  async executeCommand(id: string, ...args: any[]): Promise<any> {
    const own = stub.commands.get(id);
    if (own) return own(...args);
    stub.executed.push({ id, args });
    if (id === 'setContext') stub.contexts.set(args[0], args[1]);
    if (id === 'vscode.diff') {
      await stub.doc(args[0]);
      await stub.doc(args[1]);
      stub.shown.push({ uri: args[1], options: args[3] });
      stub.front(new TabInputTextDiff(args[0], args[1]));
    }
    if (id === '_workbench.openWith') {
      // A custom editor (the Markdown preview) opened in the group beside the first, without the keyboard.
      const [uri, viewType, [, options]] = args as [Uri, string, [number, { pinned?: boolean }]];
      let side = stub.sideGroups[0];
      if (!side) stub.sideGroups.push((side = { viewColumn: 2, tabs: [], activeTab: undefined }));
      if (!options?.pinned) side.tabs = side.tabs.filter((t) => !t.isPreview);
      const tab: StubTab = { input: new TabInputCustom(uri, viewType), group: side as unknown as StubGroup, isPreview: !options?.pinned, label: labelOf(new TabInputCustom(uri, viewType)) };
      side.tabs.push(tab);
      side.activeTab = tab;
      stub.tabsChanged.fire({ opened: [tab], closed: [], changed: [] });
    }
    return undefined;
  },
};

export const comments = {
  createCommentController(id: string, label: string) {
    const controller = {
      id,
      label,
      options: undefined as unknown,
      commentingRangeProvider: undefined as any,
      createCommentThread(uri: Uri, range: Range | undefined, cs: unknown[]): StubThread {
        const thread: StubThread = {
          uri,
          range,
          comments: cs,
          disposed: false,
          dispose() {
            thread.disposed = true;
          },
        };
        stub.threads.push(thread);
        return thread;
      },
      dispose() {},
    };
    stub.controllers.push(controller);
    return controller;
  },
};

export const languages = {
  createDiagnosticCollection: () => ({ set() {}, delete() {}, dispose() {} }),
  getDiagnostics: () => [],
  onDidChangeDiagnostics: () => disposable(),
  setTextDocumentLanguage: async (doc: Doc, languageId: string) => ((doc.languageId = languageId), doc),
  registerDefinitionProvider: disposable,
  registerDeclarationProvider: disposable,
  registerTypeDefinitionProvider: disposable,
  registerImplementationProvider: disposable,
  registerReferenceProvider: disposable,
  registerHoverProvider: disposable,
  registerDocumentHighlightProvider: disposable,
  registerDocumentSymbolProvider: disposable,
  registerFoldingRangeProvider: disposable,
};

export const extensions = {
  getExtension(id: string) {
    if (id !== 'vscode.markdown-language-features' || !stub.markdownBuiltin) return undefined;
    return { packageJSON: { contributes: { customEditors: [{ viewType: 'vscode.markdown.preview.editor' }] } } };
  },
};

export const env = {
  clipboard: {
    writeText: async (text: string) => void (stub.clipboard = text),
  },
};

/** A memento as VS Code keeps one. */
const memento = (kept: Map<string, unknown>) => ({
  get: <T>(key: string, fallback?: T) => (kept.has(key) ? kept.get(key) : fallback) as T,
  update: async (key: string, value: unknown) => void (value === undefined ? kept.delete(key) : kept.set(key, value)),
});

/**
 * An extension's context, with a workspace memento and a global memento: the ones given, to play a
 * window opened again (both) or another window of the same VS Code (the global one alone).
 */
export function extensionContext(workspace = new Map<string, unknown>(), global = new Map<string, unknown>()) {
  return {
    subscriptions: [] as Array<{ dispose(): unknown }>,
    globalState: memento(global),
    workspaceState: memento(workspace),
    /** The workspace memento's own map, to give to the context of the window opened again. */
    workspaceKept: workspace,
    /** The global memento's own map, to give to the context of any other window. */
    globalKept: global,
  };
}
