// Cortex Review: master's code review in VS Code. A window is the review of the one worktree its
// folder lies in, found by asking the hub: every changed code file of it the hub lists, each with
// its mark, the diff against what master approved or, never approved, against the merge base of
// the worktree and the main checkout, comments on lines, Explain and Approve on lines and quick
// rejects kept as not sent, approvals held by the hub, and master's Send that carries all of it.
//
// What is reviewed and its state are the hub's (src/review/model.ts); this file is the VS Code
// side: the view, the pages, the threads, the marks, the commands and keys, the status bar's keys,
// the Markdown preview beside a page, and the link.

import fs from 'node:fs';
import * as vscode from 'vscode';
import { HubError, HubUnreachable } from './hub/client.ts';
import { hubUrl } from './hub/locate.ts';
import { comparedOf, isBackWithAgent, isGone } from './hub/facts.ts';
import type { CommentKind } from './hub/types.ts';
import { confirmationWords, folderApproval } from './review/approve-folder.ts';
import { shellHasChildren, waitingToCloseWords, windowStaysOpen } from './review/close.ts';
import { FeedbackRefused, FolderRefused, NOTE_MAX, ReviewModel, type Sent } from './review/model.ts';
import { Elsewhere, typed, type Mark } from './review/elsewhere.ts';
import { findFolder } from './review/files.ts';
import { ReviewFront } from './review/front.ts';
import { KeyGuard, KeyWords, SendKeyGuard, type Press } from './review/keypress.ts';
import { KEYS } from './review/keys.ts';
import { against, diffTitle, flip, MODE_KEY, modeOf, openAs, type CodeMode } from './review/mode.ts';
import { reviewTitle, reviewWhere } from './review/names.ts';
import { fileOf, real, relOf, type Place } from './review/place.ts';
import { count, sentWords, stayWords, waitingWords } from './review/sent.ts';
import { legend, reviewView, worktreePickerWords } from './review/signs.ts';
import { UNSENT_KEY, type Unsent } from './review/unsent.ts';
import { noReviewWords, settledNotice, toldWords, worktreeLine } from './review/worktree.ts';
import { ReviewPages } from './ui/content.ts';
import { parseReviewUri } from './ui/link.ts';
import { isMarkdown, MarkdownPreview } from './ui/markdown-preview.ts';
import { ReviewMarks } from './ui/marks.ts';
import { proxyLanguage } from './ui/proxy.ts';
import { KeysStatus } from './ui/status.ts';
import { commentSide, ReviewThreads } from './ui/threads.ts';
import { ReviewTree, type Node } from './ui/tree.ts';
import { pageHere, SCHEME, sideUri } from './ui/uris.ts';

/** The texts master types into, where writing means master went elsewhere after a key. (An output or a log is none.) */
const WRITTEN = new Set(['comment', 'file', 'untitled', 'vscode-userdata', 'vscode-notebook-cell']);

/** A link's folder that a window is to show its review of, kept for the window that opens on it. */
const PENDING = 'hubReview.pending';
const PENDING_MS = 120_000;
/** The window's own record that a link or the picker opened it for the review: `s` may close it. */
const OPENED_FOR_REVIEW = 'hubReview.openedForReview';

const nameOf = (rel: string): string => rel.slice(rel.lastIndexOf('/') + 1);
/** Words ended as a sentence: a full stop when they have none. */
const sentence = (words: string): string => (/[.!?]$/.test(words.trim()) ? words.trim() : `${words.trim()}.`);
const unreachable = (url: string): string =>
  `The hub is not reachable at ${url}. Start it (cortex service start), or set its address in the setting hubReview.url.`;

const sameFolder = (a: string, b: string): boolean => {
  const ra = real(a);
  return !!ra && ra === real(b);
};
const isFolder = (folder: string): boolean => {
  try {
    return fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
};

/** A command's argument from a key: `{ key: true }` (package.json's keybindings). A button passes what it is on. */
const fromKey = (how: unknown): boolean => typeof how === 'object' && how !== null && (how as { key?: unknown }).key === true;
/** A command's argument from a comment box's button: the box and its words. */
const isReply = (how: unknown): how is vscode.CommentReply =>
  typeof how === 'object' && how !== null && typeof (how as { text?: unknown }).text === 'string' && typeof (how as { thread?: unknown }).thread === 'object';

/** The files a row command is on: the row clicked, or every row selected with it; a path itself from a test or a command. */
const relsOf = (node: unknown, nodes?: unknown): string[] => {
  const list = Array.isArray(nodes) && nodes.length ? nodes : [node];
  return list.flatMap((n) => (typeof n === 'string' ? [n] : n && typeof n === 'object' && (n as Node).type === 'file' ? [(n as { rel: string }).rel] : []));
};

export function activate(context: vscode.ExtensionContext) {
  const config = () => vscode.workspace.getConfiguration('hubReview');
  const address = (): string =>
    hubUrl({ setting: config().get<string>('url', ''), env: process.env.HUB_URL, varDir: config().get<string>('varDir', ''), builtVar: __HUB_VAR__ });
  /** The address, or why the setting names none. */
  const addressSaid = (): { url?: string; problem?: string } => {
    try {
      return { url: address() };
    } catch (err) {
      return { problem: (err as Error).message };
    }
  };
  const folders = () => (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
  // Master's unsent comments are kept in the window's own storage, per worktree: a reload loses none.
  const model = new ReviewModel({
    url: address,
    folders,
    keep: { get: () => context.workspaceState.get(UNSENT_KEY), set: (v) => context.workspaceState.update(UNSENT_KEY, v) },
  });
  /**
   * The key guards: one for the decisions (a and r), and one each for j, k and h, which
   * are never busy. A held key acts once; two quick presses each act.
   */
  const decisions = new KeyGuard();
  const moves = { next: new KeyGuard(), previous: new KeyGuard(), mode: new KeyGuard(), lines: new KeyGuard() };
  /** `s` sends only when no other review key follows it within 0.4 s. */
  const sendKeys = new SendKeyGuard();
  /** The file a key is deciding on now: a folder's approval leaves it out. */
  let decidingByKey: string | undefined;
  /** Comment boxes master has typed into and not added yet: `s` sends nothing meanwhile. */
  const drafts = new Set<string>();
  /** A decision (by key, button or row) is being taken: no other starts meanwhile. */
  let busy = false;
  /** Where master went after a key, and the file in front as the keys left it. */
  const elsewhere = new Elsewhere();
  const front = new ReviewFront();
  /** A file is being opened: the Markdown preview waits until it is in front. */
  let opening: string | undefined;
  /**
   * How a code file is shown, master's choice (h): the diff, or the file as it is now. It is kept in
   * VS Code's global storage, so every window, on any worktree, opens files as master last chose;
   * it is read each time, so a choice made in another window holds here too.
   */
  const mode = (): CodeMode => modeOf(context.globalState.get(MODE_KEY));
  /** The review in a sentence: `the code review of add-head`. */
  const where = (place: Place): string => reviewWhere(place);

  /** What master is told or asked. (The tests that run inside VS Code answer in master's place.) */
  const prompts = {
    tell(message: string): void {
      void vscode.window.showInformationMessage(message);
    },
    warn(message: string): void {
      void vscode.window.showWarningMessage(message);
    },
    /** Something that was not done, and why. */
    error(message: string): void {
      void vscode.window.showErrorMessage(message);
    },
    /** A word in the status bar for a few seconds: why a key did nothing. */
    status(message: string): void {
      vscode.window.setStatusBarMessage(`Cortex Review: ${message}`, 6000);
    },
    /** Master's own words; undefined when master leaves. */
    async words(title: string, prompt: string): Promise<string | undefined> {
      return vscode.window.showInputBox({ title, prompt, ignoreFocusOut: true });
    },
    async pick<T extends vscode.QuickPickItem>(items: T[], placeHolder: string): Promise<T | undefined> {
      return vscode.window.showQuickPick(items, { placeHolder });
    },
    /** A comment that could not be kept: try again, copy the words, or leave. */
    async notSaved(message: string): Promise<'Try Again' | 'Copy My Text' | undefined> {
      return vscode.window.showErrorMessage(message, 'Try Again', 'Copy My Text');
    },
    /** Unsent comments on a file no longer in review: copy their words, remove them, or keep them. */
    async leftBehind(message: string): Promise<'Copy Their Text' | 'Remove Them' | undefined> {
      return vscode.window.showWarningMessage(message, 'Copy Their Text', 'Remove Them');
    },
    /** One confirmation, in a modal dialog: answers whether master pressed its button. */
    async confirm(question: string, detail: string, button: string): Promise<boolean> {
      return (await vscode.window.showWarningMessage(question, { modal: true, detail }, button)) === button;
    },
    /** A note on an approval; undefined when master leaves. */
    async note(rel: string): Promise<string | undefined> {
      return vscode.window.showInputBox({
        title: `Approve ${rel} with a note`,
        prompt: 'The small change you ask for; it needs no new review (for example: merge the two loops)',
        ignoreFocusOut: true,
        validateInput: (v) => (v.trim().length > NOTE_MAX ? `A note is at most ${NOTE_MAX.toLocaleString('en-US')} characters: this one has ${v.trim().length.toLocaleString('en-US')}.` : undefined),
      });
    },
    /** What the marks mean, in a dialog. */
    async legend(text: string, detail: string): Promise<void> {
      await vscode.window.showInformationMessage(text, { modal: true, detail });
    },
  };

  /** What master is told of an action that failed. */
  const said = (what: string, err: unknown): string =>
    err instanceof HubUnreachable
      ? `${what}: not done. ${unreachable(err.url)}`
      : err instanceof HubError
        ? `${what}: the hub refused. ${err.message}`
        : `${what}: ${err instanceof Error ? err.message : String(err)}`;

  /** Runs one of master's actions; a failure is said in words, never swallowed. */
  async function act<T>(what: string, fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (err) {
      prompts.error(said(what, err));
      return undefined;
    }
  }

  // ---- what master sees -------------------------------------------------------------------

  const pages = new ReviewPages(model);
  const tree = new ReviewTree(model);
  const view = vscode.window.createTreeView('hubReview.files', { treeDataProvider: tree, canSelectMany: true });
  const threads = new ReviewThreads(model, (rel) => pages.baseOf(rel));
  const marks = new ReviewMarks(model);
  const keysStatus = new KeysStatus();
  const markdown = new MarkdownPreview();
  /** A refusal said once for a key held down. */
  const keyWords = new KeyWords((word) => prompts.status(word));
  context.subscriptions.push(
    keysStatus,
    vscode.workspace.registerFileSystemProvider(SCHEME, pages, { isReadonly: true, isCaseSensitive: true }),
    view,
    threads,
    vscode.window.registerFileDecorationProvider(marks),
    proxyLanguage({
      fileOf: (page) => {
        const at = pageHere(model.place, page);
        return model.place && at?.side === 'now' ? vscode.Uri.file(fileOf(model.place, at.rel)) : undefined;
      },
      pageOf: (file) => {
        const place = model.place;
        const rel = place && file.scheme === 'file' ? relOf(place, file.fsPath) : undefined;
        return place && rel !== undefined && model.find(rel) ? sideUri(place, rel, 'now') : undefined;
      },
    }),
    { dispose: () => model.dispose() },
  );

  /** The file of the review the editor in front shows, diff or not. */
  function fileInFront(): string | undefined {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    const uris = input instanceof vscode.TabInputTextDiff ? [input.modified, input.original] : input instanceof vscode.TabInputText ? [input.uri] : [];
    for (const uri of uris) {
      const at = pageHere(model.place, uri);
      if (at) return at.rel;
    }
    return undefined;
  }

  /**
   * How the editor in front shows its file of the review: 'diff' for a diff of it (VS Code's two
   * sides, or the hub's diff page), 'now' for its page as it is now; undefined when no page of
   * the review is in front.
   */
  function shownInFront(): CodeMode | undefined {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (input instanceof vscode.TabInputTextDiff) return pageHere(model.place, input.modified) || pageHere(model.place, input.original) ? 'diff' : undefined;
    if (!(input instanceof vscode.TabInputText)) return undefined;
    const at = pageHere(model.place, input.uri);
    return at ? (at.side === 'diff' ? 'diff' : 'now') : undefined;
  }

  /** What a key's tab is: the group and the pages it shows, to tell whether another tab came in front since the key. */
  function tabKey(): string {
    const group = vscode.window.tabGroups.activeTabGroup;
    const input = group.activeTab?.input;
    const pages = input instanceof vscode.TabInputTextDiff ? `${input.original}|${input.modified}` : input instanceof vscode.TabInputText ? `${input.uri}` : '';
    return `${group.viewColumn ?? ''}|${group.activeTab?.label ?? ''}|${pages}`;
  }

  /**
   * The page in front: the keys' context (hubReview.reviewKeys while a page of this window's
   * review is the active editor), the title bar's buttons (what h does to it: show the file now, or
   * show the diff), the status bar's keys, and the Markdown preview beside it.
   */
  function noteInFront(): void {
    const rel = fileInFront();
    const item = rel ? model.find(rel) : undefined;
    void vscode.commands.executeCommand('setContext', 'hubReview.inFront', !!item);
    void vscode.commands.executeCommand('setContext', 'hubReview.reviewKeys', !!item);
    void vscode.commands.executeCommand('setContext', 'hubReview.inFrontHasDiff', hasDiff(rel));
    void vscode.commands.executeCommand('setContext', 'hubReview.showsDiff', (shownInFront() ?? mode()) === 'diff');
    front.inFront(item ? rel : undefined);
    if (!item || !rel) keysStatus.show(undefined);
    else if (front.quiet === rel) keysStatus.show({ quiet: rel });
    else keysStatus.show({ view: !hasDiff(rel) ? '' : (shownInFront() ?? mode()) === 'diff' ? 'diff' : 'now' });
    void updateMarkdown();
  }

  /**
   * VS Code's rendered preview of a Markdown file of the review, beside its page: of the
   * file on disk, so it follows the agent's edits. A file that is no Markdown, or is not on disk,
   * closes the preview this opened; a preview master opened is left alone. None while a file opens.
   */
  function updateMarkdown(): Promise<void> | undefined {
    if (opening) return undefined;
    const place = model.place;
    const group = vscode.window.tabGroups.activeTabGroup;
    const tab = group.activeTab;
    const rel = fileInFront();
    if (place && rel && model.find(rel)) {
      const file = fileOf(place, rel);
      if (isMarkdown(rel) && config().get<boolean>('markdownPreview', true) && fs.existsSync(file)) return markdown.update(vscode.Uri.file(file), group);
      return markdown.update();
    }
    if (tab && !markdown.isPreview(tab)) return markdown.update();
    return undefined;
  }

  /** Has the file a diff (h): compared with something, and not deleted? */
  function hasDiff(rel: string | undefined): boolean {
    const item = rel ? model.find(rel) : undefined;
    return !!item && !isGone(item) && comparedOf(item) !== 'new';
  }

  /** The window that a link opened on its folder shows the review, once. */
  function checkPending(): void {
    const pending = context.globalState.get<{ folder: string; at: number }>(PENDING);
    const place = model.place;
    if (!pending || !place) return;
    if (!(Date.now() - pending.at < PENDING_MS)) return void context.globalState.update(PENDING, undefined);
    if (!sameFolder(pending.folder, place.root)) return;
    void context.globalState.update(PENDING, undefined);
    // (This window was opened for the review: `s` may close it once nothing of it is left.)
    void context.workspaceState.update(OPENED_FOR_REVIEW, true);
    void vscode.commands.executeCommand('hubReview.files.focus');
  }

  /** What the pages show changed: the names, hashes and bases of the files, or the place. */
  let pagesShow = '';
  function show(): void {
    const place = model.place;
    void vscode.commands.executeCommand('setContext', 'hubReview.active', !!place);
    void vscode.commands.executeCommand('setContext', 'hubReview.connected', model.connection === 'connected');
    noteInFront();
    tree.refresh();
    marks.refresh();
    void threads.render();
    const now = `${place?.root ?? ''}\n${model.items.map((i) => `${i.item} ${i.hash ?? ''} ${i.base}`).join('\n')}`;
    if (now !== pagesShow) {
      pagesShow = now;
      pages.refresh();
    }
    const { waiting } = model.counts();
    const toSend = waitingWords(model.unsentCount());
    void vscode.commands.executeCommand('setContext', 'hubReview.unsent', !!toSend);
    void vscode.commands.executeCommand('setContext', 'hubReview.waiting', waiting > 0);
    view.title = place ? reviewTitle(place) : 'Code Review';
    const { description, badge } = reviewView(waiting, isBackWithAgent(model.items), toSend);
    view.description = place ? description : undefined;
    view.badge = badge;
    const at = addressSaid();
    // The worktree's own line (its holder, what its holder has not read, whether it is settled), and
    // that no file is in its review yet; for a folder that is no worktree, a plain sentence saying so.
    const said = place
      ? [model.worktree && worktreeLine(model.worktree), !model.items.length && `No file is in ${where(place)} yet.`].filter(Boolean).join(' ')
      : noReviewWords(model.found, folders().length);
    view.message =
      at.problem ??
      (model.connection === 'down' ? `${unreachable(at.url!)} Trying again by itself.` : model.problem ? `The hub's lists cannot be read: ${model.problem}` : said || undefined);
    checkPending();
  }

  // ---- opening a review ---------------------------------------------------------------------

  /** Shows the review of a project's worktree: here when this window shows it, else in the window of its folder, as the hub names it. */
  async function openReview(project: string, worktree: string): Promise<void> {
    const client = model.client();
    const projects = await client.projects();
    if (!projects.some((x) => x.id === project)) throw new Error(`The hub has no project "${project}"${projects.length ? `; its projects are ${projects.map((x) => x.id).join(', ')}` : ''}`);
    const worktrees = await client.worktrees(project);
    const w = worktrees.find((x) => x.name === worktree);
    if (!w) throw new Error(`${project} has no worktree "${worktree}"${worktrees.length ? `; its worktrees are ${worktrees.map((x) => x.name).join(', ')}` : ''}`);
    if (!isFolder(w.path)) throw new Error(`The worktree ${worktree} of ${project} is no folder on this machine: ${w.path}`);
    const place = model.place;
    if (place && place.project === project && place.worktree === worktree) {
      await vscode.commands.executeCommand('hubReview.files.focus');
      await model.refresh();
      return;
    }
    await context.globalState.update(PENDING, { folder: w.path, at: Date.now() });
    // A worktree opens in a new window (or the window open on it comes to the front); an empty window is reused.
    const here = !vscode.workspace.workspaceFolders?.length || config().get<string>('openIn', 'newWindow') === 'thisWindow';
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(w.path), { forceNewWindow: !here });
  }

  /** The link: vscode://cortex.hub-review/review?project=<id>&worktree=<name>. */
  async function handleUri(uri: vscode.Uri): Promise<void> {
    await act('Open the review', async () => {
      const link = parseReviewUri(uri.path, uri.query);
      await openReview(link.project, link.worktree);
    });
  }

  /** Every worktree of every project, to pick one: each with where its code stands and who holds it. */
  async function pickAndOpen(): Promise<void> {
    const client = model.client();
    const rows: Array<vscode.QuickPickItem & { project: string; worktree: string }> = [];
    for (const p of await client.projects()) {
      if (p.there === false) continue;
      for (const w of await client.worktrees(p.id)) {
        const items = await client.items(p.id, w.name);
        rows.push({
          label: reviewTitle({ worktree: w.name }),
          description: `${p.id} · ${worktreePickerWords(items)} · ${w.holder ? `held by ${w.holder.client}` : 'no agent holds it'}`,
          detail: w.path,
          project: p.id,
          worktree: w.name,
        });
      }
    }
    if (!rows.length) return prompts.tell('No project has a worktree.');
    const picked = await prompts.pick(rows, 'The worktree whose review to open');
    if (picked) await openReview(picked.project, picked.worktree);
  }

  // ---- a file -------------------------------------------------------------------------------

  /**
   * Opens a file of the review as master chose (h): as a diff against what it is compared with (what
   * master approved, or, never approved, the file at the merge base), or alone and whole as it is now.
   * A new file is always opened alone; a deleted one as its page of what it held, alone. `quiet`,
   * asked just before the page is shown, says why it comes without the keyboard;
   * undefined: with it.
   */
  async function openItem(rel: string, quiet?: () => string | undefined): Promise<void> {
    const place = model.place;
    const item = model.find(rel);
    if (!place || !item) return prompts.tell(`${rel} is no longer in review.`);
    opening = rel;
    let why: string | undefined;
    const how = (): vscode.TextDocumentShowOptions => {
      why = quiet?.();
      return { preview: true, ...(why ? { preserveFocus: true } : {}) };
    };
    try {
      const now = sideUri(place, rel, 'now');
      if (isGone(item)) {
        // A deletion: what it held, alone; master comments on its lines or approves the deletion.
        await vscode.window.showTextDocument(sideUri(place, rel, 'base'), how());
        prompts.status(`${nameOf(rel)} (deleted: what it held): comment on its lines, or press a to approve the deletion.`);
        return;
      }
      const compared = comparedOf(item);
      try {
        if (openAs(mode(), compared) === 'diff') await pages.baseOf(rel);
      } catch (err) {
        prompts.warn(`What ${rel} is compared with cannot be read (${(err as Error).message}): the hub's diff is shown instead.`);
        const doc = await vscode.workspace.openTextDocument(sideUri(place, rel, 'diff'));
        await vscode.languages.setTextDocumentLanguage(doc, 'diff');
        await vscode.window.showTextDocument(doc, how());
        return;
      }
      if (openAs(mode(), compared) === 'now') {
        await vscode.window.showTextDocument(now, how());
        return;
      }
      await vscode.commands.executeCommand('vscode.diff', sideUri(place, rel, 'base'), now, diffTitle(nameOf(rel), compared), how());
    } finally {
      opening = undefined;
      front.brought(rel, why);
      noteInFront();
    }
  }

  /** The two inputs show the same pages. */
  const sameInput = (a: unknown, b: unknown): boolean =>
    a instanceof vscode.TabInputTextDiff
      ? b instanceof vscode.TabInputTextDiff && a.original.toString() === b.original.toString() && a.modified.toString() === b.modified.toString()
      : a instanceof vscode.TabInputText && b instanceof vscode.TabInputText && a.uri.toString() === b.uri.toString();

  /**
   * h, Alt+H or the title bar's button: the file in front switches between its diff against what it
   * is compared with and the file as it is now, from what it shows (not from the choice, which may
   * differ: a new file that gained a base, or a page a comment thread opened), and so does every file
   * opened after it, in every window. A new file has no diff, and a deleted one only what it held:
   * nothing changes.
   */
  async function switchMode(to: CodeMode | undefined, key: boolean): Promise<void> {
    if (key && !(await moved('mode', KEYS.mode))) return;
    const rel = fileInFront();
    const item = rel ? model.find(rel) : undefined;
    if (!rel || !item) return prompts.status('No file of this review is in front.');
    if (isGone(item)) return prompts.status(`${rel} is deleted: there is only what it held.`);
    const compared = comparedOf(item);
    if (compared === 'new') return prompts.status(`${rel} is new: there is only the file as it is now.`);
    const chosen = to ?? flip(shownInFront() ?? mode());
    await context.globalState.update(MODE_KEY, chosen);
    const before = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    await openItem(rel);
    // The page it was shown on gives way to the new one (a preview tab has already).
    const group = vscode.window.tabGroups.activeTabGroup;
    const front = group.activeTab?.input;
    const old = group.tabs.find((t) => sameInput(t.input, before) && !sameInput(t.input, front));
    if (old) await Promise.resolve(vscode.window.tabGroups.close(old, true)).catch(() => {});
    noteInFront();
    prompts.status(chosen === 'diff' ? `${rel}: the diff against ${against(compared)} (h: the file as it is now).` : `${rel}: the file as it is now (h: the diff against ${against(compared)}).`);
  }

  /**
   * Brings a file to the front and shows its row. After a key (`mark`), it takes the keyboard only
   * while master is still where the key was pressed, and within LATE_MS of it; otherwise it
   * comes without the keyboard and the status bar offers to put it there.
   */
  async function bring(rel: string, mark?: Mark): Promise<void> {
    const quiet = mark ? () => elsewhere.why(mark, tabKey(), vscode.window.state.focused) ?? (elsewhere.late(mark) ? 'it came late after the key' : undefined) : undefined;
    await openItem(rel, quiet);
    const node = tree.nodeOf(rel);
    if (node && view.visible) await Promise.resolve(view.reveal(node, { select: true, focus: false })).catch(() => {});
  }

  /** A press of j, k or h, through its guard: does it act? A held key acts once. */
  async function moved(guard: keyof typeof moves, letter: string): Promise<boolean> {
    sendKeys.typed();
    const say = keyWords.press(guard, letter);
    front.focused(fileInFront()); // (the key reached the page in front: it has the keyboard)
    const press = await moves[guard].pressed();
    moves[guard].done();
    if (press === 'held') say(`${letter} followed the key before too quickly: press ${letter} again.`);
    return press === 'decides';
  }

  /** The next (or previous) file that waits for master, from the file in front. */
  async function toReview(step: 1 | -1, key: boolean): Promise<void> {
    const mark = key ? elsewhere.mark(tabKey()) : undefined;
    if (key && !(await moved(step === 1 ? 'next' : 'previous', step === 1 ? KEYS.next : KEYS.previous))) return;
    const place = model.place;
    if (!place) return;
    const from = fileInFront();
    const rel = model.next(from, step);
    if (!rel) return prompts.tell(`No file of ${where(place)} waits for your review.`);
    if (rel === from) return prompts.status(`${rel} is the only file that waits for your review.`);
    await bring(rel, mark);
  }

  // ---- decisions ----------------------------------------------------------------------------

  /**
   * Approves or rejects a file; answers whether it was done. A refusal is told, never swallowed.
   * An approval is one request, final at once and held by the hub until master's Send; a reject
   * is kept in the window, not sent, and asks nothing. `away`: a key brought the next file before
   * the hub answered; a refusal then says how to go back to this one (k), and the file is not
   * brought back by itself. `note`: master's note on the approval.
   */
  async function decide(rel: string, decision: 'approve' | 'reject', away = false, note?: string): Promise<boolean> {
    const back = away ? ' Press k to go back to it.' : '';
    const refused = model.refusal(rel, decision);
    if (refused) {
      prompts.warn(`${refused}${back}`);
      return false;
    }
    if (decision === 'reject') {
      try {
        if (model.reject(rel) === 'already') {
          prompts.status(`${rel} is already rejected${model.rejectedUnsent(rel) ? ', not sent' : ''}.`);
          return false;
        }
        prompts.status(`${rel} is rejected, not sent: your Send carries it.`);
        return true;
      } catch (err) {
        prompts.error(`${said(`Reject ${rel}`, err)}${back}`);
        return false;
      }
    }
    try {
      await model.approve(rel, note);
      const pending = model.unsentOf(rel).length;
      if (pending)
        prompts.status(`${rel} is approved, not sent yet. ${pending === 1 ? 'Its comment goes' : `Its ${pending} comments go`} with the Send: it comes back to you once ${pending === 1 ? 'it is' : 'they are'} worked in.`);
      else if (note) prompts.status(`${rel} is approved with your note, not sent yet.`);
      return true;
    } catch (err) {
      if (err instanceof HubError && err.code === 'changed') {
        // (The model has read the list again; the page is read again, so master sees what stands now.)
        pages.refresh();
        if (away) prompts.warn(`${rel}: changed since it was shown: nothing was approved.${back}`);
        else prompts.warn(`${rel} changed since it was shown: look at it again. Nothing was decided.`);
      } else prompts.error(`${said(`Approve ${rel}`, err)}${back}`);
      return false;
    }
  }

  /** A decision from a row of the view, on that row or on every row selected with it. */
  async function decideRows(rels: string[], decision: 'approve' | 'reject'): Promise<void> {
    if (busy) return prompts.status('The decision before is still being taken.');
    busy = true;
    try {
      for (const rel of rels) await decide(rel, decision);
    } finally {
      busy = false;
    }
  }

  /** The next file that waits after `rel`, without it; undefined when none, or master turned it off. */
  const nextAfter = (rel: string): string | undefined => {
    if (!config().get<boolean>('nextAfterDecision', true)) return undefined;
    const next = model.next(rel, 1);
    return next && next !== rel ? next : undefined;
  };

  /**
   * A decision on the file in front, from its title bar's button (or Approve with a Note…): taken,
   * then the next file that waits is brought. By key, see decideByKey.
   */
  async function decideInFront(decision: 'approve' | 'reject', key: boolean, note?: string): Promise<void> {
    if (key) return decideByKey(decision);
    if (busy) return prompts.status('The decision before is still being taken.');
    const rel = fileInFront();
    if (!rel || !model.find(rel)) return prompts.status('No file of this review is in front.');
    busy = true;
    let done = false;
    try {
      done = await decide(rel, decision, false, note);
    } finally {
      busy = false;
    }
    const place = model.place;
    if (!done || !place || fileInFront() !== rel) return;
    const next = nextAfter(rel);
    if (!next) {
      if (config().get<boolean>('nextAfterDecision', true)) prompts.tell(`${rel} is ${decision === 'approve' ? 'approved' : 'rejected'}. No other file of ${where(place)} waits for your review.`);
      return;
    }
    await bring(next);
  }

  /**
   * A decision on the file in front by its key, a or r:
   *
   * 1. The guard decides whether the press counts: at once, or 150 ms later when it follows another
   *    within a second (a held key counts once). A held key and a press while the decision before is
   *    with the hub say so in the status bar and stop. A decision refused before any request (a
   *    on a file rejected and not sent, r on an approved one) is said, and nothing moves.
   * 2. The next file that waits is brought at the key, before the hub answers (while the guard
   *    watches the press, at once). It takes the keyboard only while master is still where the key
   *    was pressed.
   * 3. The decision is taken. A refusal is said in words naming the file; k goes back to it.
   * 4. A press that turns out to be a held key brings the first file back, when the next one was
   *    brought early.
   */
  async function decideByKey(decision: 'approve' | 'reject'): Promise<void> {
    const letter = decision === 'approve' ? KEYS.approve : KEYS.reject;
    sendKeys.typed();
    const say = keyWords.press(`${decision}InFront`, letter);
    const mark = elsewhere.mark(tabKey());
    const rel = fileInFront();
    front.focused(rel); // (the key reached the page in front: it has the keyboard)
    let verdict: Press | undefined;
    const pressed = new Promise<Press>((then) => decisions.press((p) => then((verdict = p))));
    const refused = rel && model.find(rel) ? model.refusal(rel, decision) : 'No file of this review is in front.';
    if (refused) {
      void pressed.then((p) => p === 'decides' && decisions.done());
      decisions.refused();
      return say(refused);
    }
    // While the guard watches the press, the next file comes at the key all the same: a moment later
    // master may be in a box the review cannot see.
    let early: string | undefined;
    if (verdict === undefined && !busy) {
      early = nextAfter(rel!);
      if (early) await bring(early, mark);
    }
    const press = await pressed;
    if (press !== 'decides') {
      // A held key: nothing is decided, and the file it was pressed on comes back.
      if (early && fileInFront() === early && model.find(rel!)) await bring(rel!);
      if (press === 'busy') say('The decision before is still being taken.');
      if (press === 'held') say(`${letter} followed the key before too quickly: press ${letter} again.`);
      return;
    }
    try {
      if (busy) return say('The decision before is still being taken.');
      const next = early ?? nextAfter(rel!);
      if (!early && next) await bring(next, mark);
      busy = true;
      decidingByKey = rel;
      let done = false;
      try {
        done = await decide(rel!, decision, !!next && fileInFront() !== rel);
      } finally {
        busy = false;
        decidingByKey = undefined;
      }
      const place = model.place;
      if (done && !next && place && config().get<boolean>('nextAfterDecision', true))
        prompts.tell(`${rel} is ${decision === 'approve' ? 'approved' : 'rejected'}. No other file of ${where(place)} waits for your review.`);
    } finally {
      decisions.done();
    }
  }

  /**
   * Approve with a Note… (the row's menu, the title bar's `…`): master's words ask for a small change
   * that needs no new review; the note goes with the approval at master's Send.
   */
  async function approveWithNote(node?: unknown): Promise<void> {
    const rel = relsOf(node)[0] ?? fileInFront();
    if (!rel || !model.find(rel)) return prompts.status('No file of this review is in front.');
    const refused = model.refusal(rel, 'approve');
    if (refused) return prompts.warn(refused);
    const note = (await prompts.note(rel))?.trim();
    if (!note) return;
    if (note.length > NOTE_MAX) return prompts.warn(`A note is 1 to ${NOTE_MAX.toLocaleString('en-US')} characters: yours has ${note.length.toLocaleString('en-US')}. Nothing was approved.`);
    if (fileInFront() === rel) return decideInFront('approve', false, note);
    if (busy) return prompts.status('The decision before is still being taken.');
    busy = true;
    try {
      await decide(rel, 'approve', false, note);
    } finally {
      busy = false;
    }
  }

  async function commentItem(node: unknown): Promise<void> {
    const rel = relsOf(node)[0];
    if (!rel) return;
    const text = await prompts.words(`Comment on ${rel}`, 'On the whole file. Kept as not sent until your Send.');
    if (!text?.trim()) return;
    await act(`Comment on ${rel}`, async () => {
      model.comment(rel, undefined, text.trim());
      await threads.render();
    });
  }

  /**
   * Master pressed Add Comment (or Ctrl+Enter), Explain This or Approve These Lines in a comment
   * box: the comment is kept as not sent, in its thread. When it cannot be kept, the box keeps
   * master's words.
   */
  async function submit(reply: vscode.CommentReply, kind?: Exclude<CommentKind, 'comment'>): Promise<void> {
    for (;;) {
      try {
        await threads.submit(reply, kind);
        return;
      } catch (err) {
        const picked = await prompts.notSaved(`Comment: not kept. ${err instanceof Error ? err.message : String(err)}`);
        if (picked === 'Copy My Text') await vscode.env.clipboard.writeText(reply.text);
        if (picked !== 'Try Again') return;
      }
    }
  }

  /**
   * Explain This and Approve These Lines. From a comment box's button: that box's lines,
   * as that kind. From Alt+E or Alt+A with lines selected on a page of the review: a new box opens on
   * those lines as that kind, and the file stays as it was. Both keys pass the same-key guard.
   */
  async function onLines(kind: Exclude<CommentKind, 'comment'>, how: unknown): Promise<void> {
    if (isReply(how)) return submit(how, kind);
    if (!fromKey(how)) return;
    sendKeys.typed();
    if (!(await moved('lines', kind === 'explain' ? 'Alt+E' : 'Alt+A'))) return;
    const editor = vscode.window.activeTextEditor;
    const at = editor ? pageHere(model.place, editor.document.uri) : undefined;
    if (!editor || !at || !model.find(at.rel)) return prompts.status('No file of this review is in front.');
    if (at.side !== commentSide(model.find(at.rel))) return prompts.status('Select the lines on the file as it is now: the other side takes no comment.');
    const sel = editor.selection;
    if (!sel || sel.isEmpty) return prompts.status(`Select the lines to ${kind === 'explain' ? 'explain' : 'approve'} first.`);
    // A selection that ends at the start of a line does not take that line in.
    const last = sel.end.line > sel.start.line && sel.end.character === 0 ? sel.end.line - 1 : sel.end.line;
    threads.openBox(kind, editor.document.uri, sel.start.line, last);
    prompts.status(`${kind === 'explain' ? 'Explain' : 'Approve'} lines ${sel.start.line + 1}-${last + 1} of ${at.rel}: words are optional. ${at.rel} stays as it was.`);
  }

  /** The words of unsent comments, to copy: each with its file and lines. */
  const wordsOf = (list: Unsent[]): string =>
    list.map((u) => `${u.rel}${u.anchor ? `:${u.anchor.lines[0]}-${u.anchor.lines[1]}` : ''}\n${u.text || (u.kind === 'reject' ? '(reject)' : `(${u.kind})`)}`).join('\n\n');

  /**
   * Master's Send of this worktree (Send Feedback, or `s`): every comment and reject not sent of its
   * files, and every approval of the worktree the hub holds, in one request; its holder is woken
   * once. Master may send after reviewing only some files. When the hub refuses, nothing was
   * sent: master is told which file, and everything stays not sent. Answers what went, or undefined
   * when nothing went.
   */
  async function sendFeedback(): Promise<Sent | undefined> {
    const place = model.place;
    if (!place) return void prompts.tell(`${noReviewWords(model.found, folders().length) ?? ''} There is no feedback to send.`.trim());
    if (model.busySending) return void prompts.status('The feedback is being sent.');
    if (busy) return void prompts.status('The decision before is still being taken.');
    // A box being edited holds words not saved yet: they would be lost, and the old words sent.
    if (threads.editingAny()) return void prompts.warn('Save or Cancel the comment you are editing, then send. Nothing was sent.');
    let sent: Sent;
    try {
      sent = await model.send();
    } catch (err) {
      const stay = stayWords(model.unsentCount());
      if (err instanceof FeedbackRefused && err.error.code === 'changed' && err.rel) {
        pages.refresh(); // (the model has read the list again)
        prompts.warn(`Send feedback: ${err.rel} changed since it was shown: look at it again, then send again. ${stay}`);
        if (model.find(err.rel)) {
          // Master looks again at it in front; its comments are bound to it as it is now, so the next Send takes them.
          await Promise.resolve(bring(err.rel)).catch(() => {});
          model.lookedAgain(err.rel);
        }
      } else if (err instanceof FeedbackRefused) {
        prompts.error(`Send feedback: the hub refused${err.rel ? ` the comments on ${err.rel}` : ''}: ${sentence(err.reason)} ${stay}`);
      } else prompts.error(`${said('Send feedback', err)} ${stay}`);
      return undefined;
    }
    if (sent.asked) {
      // The Send's notice says who it reaches: the worktree's holder as the hub lists it now.
      const isSettled = await model.worktreeSettled().catch(() => false);
      prompts.tell(sentWords(where(place), sent, toldWords(model.worktree?.holder)));
      // A Send that left the worktree settled: the coordinator merges it now.
      if (isSettled) prompts.tell(settledNotice(place.worktree));
    } else if (!sent.left.length) prompts.tell(`Nothing waits to be sent in ${where(place)}.`);
    for (const { rel, count: n } of sent.left) {
      const list = model.unsentOf(rel);
      const picked = await prompts.leftBehind(`${rel} is no longer in review: its ${count(n, 'comment')} cannot be sent and stay kept.`);
      if (picked === 'Copy Their Text') await vscode.env.clipboard.writeText(wordsOf(list));
      if (picked === 'Remove Them') model.removeUnsentOf(rel);
    }
    return sent.asked ? sent : undefined;
  }

  // ---- s: send and close ----------------------------------------------------------

  /** Terminals whose shell runs a program now, as VS Code's shell integration tells it. */
  const runningShells = new Map<vscode.Terminal, unknown>();
  async function runningTerminal(): Promise<string | undefined> {
    for (const t of vscode.window.terminals ?? []) {
      if (t.exitStatus) continue;
      const running = runningShells.has(t) || (await shellHasChildren(await Promise.resolve(t.processId).then((pid) => pid, () => undefined)));
      if (running && !t.exitStatus) return t.name;
    }
    return undefined;
  }

  /** The pages of this review open in tabs. */
  const reviewTabs = (): vscode.Tab[] =>
    vscode.window.tabGroups.all.flatMap((g) =>
      g.tabs.filter((tab) => {
        const input = tab.input;
        if (input instanceof vscode.TabInputTextDiff) return !!(pageHere(model.place, input.original) || pageHere(model.place, input.modified));
        return input instanceof vscode.TabInputText && !!pageHere(model.place, input.uri);
      }),
    );

  /**
   * After a Send by `s`: the window closes, as the old one did, when nothing of the worktree is left
   * (no file waits, nothing is left to send) and nothing of master's would be lost or cut short.
   * Otherwise it stays, and says why. Answers the words of why it stays, or undefined when it closed.
   */
  async function closeWhenDone(): Promise<string | undefined> {
    const place = model.place;
    if (!place) return 'this window shows no review';
    await model.refresh().catch(() => {});
    const waiting = model.counts().waiting;
    if (waiting) return waitingToCloseWords(waiting, isBackWithAgent(model.items));
    const left = waitingWords(model.unsentCount());
    if (left) return `${left} still wait to be sent`;
    const dirty = vscode.workspace.textDocuments.some((d) => (d as { isDirty?: boolean }).isDirty === true);
    const activity = { terminal: await runningTerminal(), debug: !!vscode.debug?.activeDebugSession, task: (vscode.tasks?.taskExecutions?.length ?? 0) > 0 };
    const why = windowStaysOpen(place.root, vscode.workspace.workspaceFolders, context.workspaceState.get<boolean>(OPENED_FOR_REVIEW) === true, dirty, activity);
    if (why) return why;
    const tabs = reviewTabs();
    if (tabs.length) await Promise.resolve(vscode.window.tabGroups.close(tabs, true)).catch(() => {});
    await vscode.commands.executeCommand('workbench.action.closeWindow');
    return undefined;
  }

  /**
   * `s`, `Alt+S` or the command Send Feedback and Close: master's Send of the worktree at once, with
   * no list first, then the window closes when nothing of the worktree is left (closeWhenDone). By
   * key, it passes the guard a and r share (a held s sends once), waits 0.4 s, and sends nothing
   * when another review key followed it; nothing is sent while a comment is being edited or a box
   * holds words not added.
   */
  async function sendAndClose(how?: unknown): Promise<void> {
    const key = fromKey(how);
    if (!key) {
      if (threads.editingAny() || drafts.size) return prompts.warn('Save or Cancel the comment you are editing, then send. Nothing was sent.');
      const sent = await sendFeedback();
      if (!sent) return;
      const stays = await closeWhenDone();
      if (stays) prompts.tell(`The window stays open: ${stays}.`);
      return;
    }
    const say = keyWords.press('send', 's');
    front.focused(fileInFront());
    const alone = sendKeys.alone();
    const press = await decisions.pressed();
    if (press === 'held') return say('s followed the key before too quickly: press s again.');
    if (press === 'busy') return say('The decision before is still being taken.');
    try {
      if (!(await alone)) return say('s was followed by other keys: nothing sent. Press s alone to send.');
      if (busy) return say('The decision before is still being taken.');
      if (threads.editingAny() || drafts.size) return say('Save or Cancel the comment you are editing, then press s.');
      // (The guard a and r share is held meanwhile: no decision by key starts while it sends.)
      const sent = await sendFeedback();
      if (!sent) return;
      const stays = await closeWhenDone();
      if (stays) prompts.tell(`The window stays open: ${stays}.`);
    } finally {
      decisions.done();
    }
  }

  // ---- approve a folder ------------------------------------------------------

  /** Only one folder's approval at a time per window. */
  let approvingFolder = false;

  /**
   * Approve All in This Folder (a folder row's check-all) or Approve All Waiting Files (the view's
   * title): every waiting file under it, in the tree's order, after one confirmation, in one request
   * (200 at most each), each bound to the hash its row had when the confirmation was shown.
   */
  async function approveFolder(node?: unknown): Promise<void> {
    const place = model.place;
    if (!place) return;
    if (approvingFolder) return prompts.status('A folder is being approved.');
    const tree0 = tree.folders();
    const folderNode = node && typeof node === 'object' && (node as Node).type === 'folder' ? (node as Extract<Node, { type: 'folder' }>) : undefined;
    const folder = folderNode ? findFolder(tree0, folderNode.folder.path) : tree0;
    if (!folder) return;
    const plan = folderApproval(folder, model.items, {
      rejected: (rel) => model.rejectedUnsent(rel),
      unsent: (rel) => model.unsentOf(rel).filter((u) => u.kind !== 'reject').length,
      deciding: decidingByKey,
    });
    const named = folder.path ? `${folder.path}/` : where(place);
    if (!plan.files.length) return prompts.tell(`No file in ${named} waits for your review${plan.left.length ? ` that can be approved now: ${plan.left.map((l) => `${l.rel} (${l.why})`).join(', ')}` : ''}.`);
    approvingFolder = true;
    try {
      const words = confirmationWords(named, plan);
      if (!(await prompts.confirm(words.question, words.detail, words.button))) return;
      try {
        const n = await model.approveFiles(plan.files);
        prompts.tell(`${count(n, 'file')} approved in ${named}. They go to the worktree's holder with your next Send.`);
      } catch (err) {
        if (!(err instanceof FolderRefused)) throw err;
        const went = err.approved ? `${count(err.approved, 'file')} ${err.approved === 1 ? 'was' : 'were'} approved; the rest was not` : 'Nothing was approved';
        const why =
          err.error instanceof HubError && err.error.code === 'changed' && err.rel
            ? `${err.rel} changed since the confirmation was shown. Look at it, then approve again.`
            : err.error instanceof HubUnreachable
              ? unreachable(err.error.url)
              : `${err.rel ? `${err.rel}: ` : ''}${sentence(err.reason)}`;
        if (err.error instanceof HubError && err.error.code === 'changed') pages.refresh();
        prompts.warn(`${went}: ${why}`);
      }
    } finally {
      approvingFolder = false;
    }
  }

  // ---- commands and events ------------------------------------------------------------------

  const command = (id: string, fn: (...args: any[]) => unknown) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  command('hubReview.open', () => act("Open a worktree's review", pickAndOpen));
  command('hubReview.legend', () => {
    const { files, folders } = legend();
    return prompts.legend('What the marks mean', ['Files:', ...files, '', 'Folders:', ...folders].join('\n'));
  });
  command('hubReview.refresh', () => {
    model.retryNow();
    return act('Refresh', () => model.reload());
  });
  command('hubReview.openItem', (node: unknown) => {
    const rel = relsOf(node)[0];
    return rel && act(`Open ${rel}`, () => openItem(rel));
  });
  command('hubReview.approve', (node: unknown, nodes?: unknown) => decideRows(relsOf(node, nodes), 'approve'));
  command('hubReview.reject', (node: unknown, nodes?: unknown) => decideRows(relsOf(node, nodes), 'reject'));
  command('hubReview.approveWithNote', (node?: unknown) => act('Approve with a note', () => approveWithNote(node)));
  command('hubReview.commentItem', commentItem);
  command('hubReview.addComment', (reply: vscode.CommentReply) => submit(reply));
  command('hubReview.explain', (how?: unknown) => act('Explain these lines', () => onLines('explain', how)));
  command('hubReview.approveLines', (how?: unknown) => act('Approve these lines', () => onLines('approve', how)));
  command('hubReview.sendFeedback', () => act('Send feedback', sendFeedback));
  command('hubReview.sendAndClose', (how?: unknown) => act('Send feedback', () => sendAndClose(how)));
  command('hubReview.approveFolder', (node?: unknown) => act('Approve the folder', () => approveFolder(node)));
  command('hubReview.approveAll', () => act('Approve every waiting file', () => approveFolder()));
  command('hubReview.editUnsent', (c: unknown) => act('Edit the comment', () => threads.edit(c)));
  command('hubReview.saveUnsent', (c: unknown) => act('Save the comment', () => threads.save(c)));
  command('hubReview.cancelUnsent', (c: unknown) => act('Cancel the edit', () => threads.cancel(c)));
  command('hubReview.removeUnsent', (c: unknown) => act('Remove the comment', () => threads.remove(c)));
  command('hubReview.approveInFront', (how?: unknown) => decideInFront('approve', fromKey(how)));
  command('hubReview.rejectInFront', (how?: unknown) => decideInFront('reject', fromKey(how)));
  command('hubReview.next', (how?: unknown) => act('Next file to review', () => toReview(1, fromKey(how))));
  command('hubReview.previous', (how?: unknown) => act('Previous file to review', () => toReview(-1, fromKey(how))));
  command('hubReview.switchMode', (how?: unknown) => act('Switch between the diff and the file now', () => switchMode(undefined, fromKey(how))));
  command('hubReview.showNow', () => act('Show the file as it is now', () => switchMode('now', false)));
  command('hubReview.showDiff', () => act('Show the diff', () => switchMode('diff', false)));
  // The status bar's offer when a key brought a file without the keyboard: the keyboard goes into it.
  command('hubReview.focusInFront', async () => {
    await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
    front.focused(fileInFront());
    noteInFront();
  });

  const quietly = (p: Promise<unknown>) => void p.catch(() => {});
  /** Each document by itself, to tell where master writes: an untitled name is given again to the next new text. */
  const ids = new WeakMap<object, string>();
  let documents = 0;
  const idOf = (doc: object): string => {
    let id = ids.get(doc);
    if (id === undefined) ids.set(doc, (id = String(++documents)));
    return id;
  };
  context.subscriptions.push(
    model.onChange(show),
    vscode.window.tabGroups.onDidChangeTabs((e) => {
      // The page the preview stands beside was closed: the preview goes too, save for the next Markdown file.
      markdown.sourceClosed(e.closed ?? [], opening);
      noteInFront();
    }),
    vscode.window.tabGroups.onDidChangeTabGroups((e) => {
      markdown.sourceClosed((e.closed ?? []).flatMap((g) => g.tabs));
      noteInFront();
    }),
    vscode.window.onDidChangeActiveTextEditor(noteInFront),
    // A click or a key in the page that came without the keyboard: it has the keyboard now.
    vscode.window.onDidChangeTextEditorSelection((e) => {
      if (e.kind !== vscode.TextEditorSelectionChangeKind.Mouse && e.kind !== vscode.TextEditorSelectionChangeKind.Keyboard) return;
      const at = pageHere(model.place, e.textEditor.document.uri);
      if (!at || at.rel !== front.quiet) return;
      front.focused(at.rel);
      noteInFront();
    }),
    // A comment box master wrote in, or a text master typed into (a letter or two, or a phrase an
    // input method commits; not a page read again or a paste): master went there after a key, and
    // the next file comes without the keyboard. A text closed, or a comment box emptied, is left.
    vscode.workspace.onDidChangeTextDocument((e) => {
      const doc = e.document;
      // A comment box that holds words not added yet, typed or pasted: `s` sends nothing meanwhile.
      if (doc.uri.scheme === 'comment') {
        if (doc.getText().trim()) drafts.add(idOf(doc));
        else drafts.delete(idOf(doc));
      }
      if (!WRITTEN.has(doc.uri.scheme) || !typed(e.contentChanges)) return;
      const writing = doc.uri.scheme === 'comment' ? doc.getText().trim() !== '' : doc.uri.scheme === 'untitled' || doc.isDirty;
      if (writing) elsewhere.wrote(idOf(doc));
      else elsewhere.left(idOf(doc));
    }),
    // A page closed: a decision goes by the list's hash again.
    vscode.workspace.onDidCloseTextDocument((doc) => {
      if (WRITTEN.has(doc.uri.scheme)) elsewhere.left(idOf(doc));
      if (doc.uri.scheme === 'comment') drafts.delete(idOf(doc));
      const at = pageHere(model.place, doc.uri);
      if (at?.side === 'now') model.forget(at.rel);
    }),
    // Coming back to the window: the hub is tried again at once, and the list read again.
    vscode.window.onDidChangeWindowState((state) => {
      if (!state.focused) return;
      model.retryNow();
      if (model.connection === 'connected') quietly(model.refresh());
      checkPending();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('hubReview.url') || e.affectsConfiguration('hubReview.varDir')) {
        model.reconnect();
        show();
      }
      if (e.affectsConfiguration('explorer.compactFolders')) tree.refresh();
      if (e.affectsConfiguration('hubReview.markdownPreview')) void updateMarkdown();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => quietly(model.reload())),
    vscode.window.registerUriHandler({ handleUri: (uri) => void handleUri(uri) }),
  );
  // A program running in a terminal keeps the window open after `s` (VS Code's shell integration).
  if (vscode.window.onDidStartTerminalShellExecution) {
    context.subscriptions.push(
      vscode.window.onDidStartTerminalShellExecution((e) => runningShells.set(e.terminal, e.execution)),
      vscode.window.onDidEndTerminalShellExecution((e) => {
        if (runningShells.get(e.terminal) === e.execution) runningShells.delete(e.terminal);
      }),
      vscode.window.onDidCloseTerminal((t) => runningShells.delete(t)),
    );
  }

  show();
  model.start();

  // For the tests that run inside VS Code.
  return { model, tree, view, threads, pages, marks, keysStatus, markdown, front, elsewhere, prompts, handleUri, openReview, openItem, fileInFront, show, sendFeedback, sendAndClose, approveFolder, mode };
}

export function deactivate(): void {}
