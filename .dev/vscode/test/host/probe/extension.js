// For the real key test (test/host/cold.ts) only; never shipped. The test drives the installed
// package from outside, by keys pressed on the display, and counts by the hub. What it cannot see
// from outside this says from inside the same window: which file is in front, what the view lists,
// what master was told, what a place holds that letters were typed into, where a long line wraps.
// It also puts the keyboard where the test asks (a comment box, the view, a terminal), since those
// are places master reaches with the pointer.
//
// The test writes "<n>.ask" into the folder HUB_REVIEW_PROBE names, and "<n>.json" is the
// answer. Without that variable it does nothing. It takes no decision of the review: every
// approval, reject and Send of a run comes from a key.
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const REVIEW = 'cortex.hub-review';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The review's own exports, once it is active. */
function review() {
  const ext = vscode.extensions.getExtension(REVIEW);
  return ext && ext.isActive ? ext.exports : undefined;
}

/** What the review told master (notices) and said in the status bar, kept as it comes. */
const told = [];
const said = [];
let listening;
function listen(api) {
  if (listening === api) return;
  listening = api;
  for (const how of ['tell', 'warn', 'error']) {
    const was = api.prompts[how];
    api.prompts[how] = (message) => {
      told.push(message);
      return was(message);
    };
  }
  const status = api.prompts.status;
  api.prompts.status = (message) => {
    said.push(message);
    return status(message);
  };
}

const kindOf = (input) =>
  input instanceof vscode.TabInputTextDiff
    ? 'diff'
    : input instanceof vscode.TabInputText
      ? 'text'
      : input instanceof vscode.TabInputWebview
        ? `webview:${input.viewType}`
        : input instanceof vscode.TabInputCustom
          ? `custom:${input.viewType}`
          : 'other';

/** The rows of the view, folders opened: each file with the words behind its name. */
function rows(api, node) {
  return api.tree.getChildren(node).flatMap((n) => {
    if (n.type === 'folder') return rows(api, n);
    const row = api.tree.getTreeItem(n);
    return [[n.rel, typeof row.description === 'string' ? row.description : '']];
  });
}

/** Where the keyboard was when the test pressed the probe's key (keybindings.json of the test's profile). */
let focus;

function state() {
  const group = vscode.window.tabGroups.activeTabGroup;
  const tab = group.activeTab;
  const editor = vscode.window.activeTextEditor;
  const seen = {
    ready: false,
    tab: tab?.label,
    diff: tab?.input instanceof vscode.TabInputTextDiff,
    tabs: vscode.window.tabGroups.all.flatMap((g, n) => g.tabs.map((t) => ({ group: n, label: t.label, active: t.isActive, kind: kindOf(t.input) }))),
    groups: vscode.window.tabGroups.all.length,
    focused: vscode.window.state.focused,
    trusted: vscode.workspace.isTrusted,
    folders: (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath),
    editor: editor?.document.uri.toString(),
    drafts: vscode.workspace.textDocuments.filter((d) => d.uri.scheme === 'comment').map((d) => d.getText()),
    focus,
    told: [...told],
    said: [...said],
  };
  const api = review();
  if (!api) return seen;
  listen(api);
  const place = api.model.place;
  return {
    ...seen,
    ready: true,
    connection: api.model.connection,
    place: place ? `${place.project} ${place.worktree}` : undefined,
    front: api.fileInFront(),
    title: api.view.title,
    description: api.view.description,
    badge: api.view.badge?.value,
    visible: api.view.visible,
    rows: rows(api),
    waiting: api.model.waiting().map((i) => i.item),
    order: api.model.order(),
    unsent: api.model.unsentCount(),
    keys: api.keysStatus.item.text,
  };
}

/** How the longest line of the editor in front is drawn: `rowEnd` is where its first row on the screen ends. */
async function wrap() {
  const setting = vscode.workspace.getConfiguration('diffEditor').inspect('wordWrap');
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
  const answer = {
    tab: tab?.label,
    diff: tab?.input instanceof vscode.TabInputTextDiff,
    setting: { default: setting?.defaultValue, user: setting?.globalValue, holds: vscode.workspace.getConfiguration('diffEditor').get('wordWrap') },
  };
  const editor = vscode.window.activeTextEditor;
  if (!editor) return answer;
  let longest = 0;
  for (let n = 1; n < editor.document.lineCount; n++) if (editor.document.lineAt(n).text.length > editor.document.lineAt(longest).text.length) longest = n;
  editor.selection = new vscode.Selection(longest, 0, longest, 0);
  await vscode.commands.executeCommand('cursorMove', { to: 'wrappedLineEnd' });
  return { ...answer, file: path.basename(editor.document.uri.path), longest: editor.document.lineAt(longest).text.length, rowEnd: editor.selection.active.character };
}

const terminals = [];

async function look(ask) {
  // Commands of VS Code, one after the other: `[["workbench.action.showCommands"], ["hubReview.openItem", "src/a.ts"]]`.
  for (const [command, ...args] of ask.run ?? []) await vscode.commands.executeCommand(command, ...args);
  // The lines (counted from 1) selected in the editor in front.
  if (ask.select) {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return { error: 'no editor has the keyboard' };
    const [first, last] = ask.select;
    editor.selection = new vscode.Selection(first - 1, 0, last - 1, editor.document.lineAt(last - 1).text.length);
  }
  // A new comment box on the line the cursor stands on (or the lines selected), the keyboard in it.
  if (ask.box) {
    await vscode.commands.executeCommand('workbench.action.addComment');
    for (let i = 0; i < 100 && vscode.window.activeTextEditor?.document.uri.scheme !== 'comment'; i++) await sleep(50);
    if (vscode.window.activeTextEditor?.document.uri.scheme !== 'comment') return { error: 'no comment box took the keyboard', ...state() };
  }
  // The view, the keyboard on the row of that file.
  if (ask.reveal) {
    const api = review();
    const node = api?.tree.nodeOf(ask.reveal);
    if (!node) return { error: `the view has no row for ${ask.reveal}`, ...state() };
    await vscode.commands.executeCommand('hubReview.files.focus');
    await api.view.reveal(node, { select: true, focus: true });
  }
  // A terminal whose program writes what it is sent into that file, the keyboard in it.
  if (ask.terminal) {
    const terminal = vscode.window.createTerminal({ name: 'letters', shellPath: '/bin/sh', shellArgs: ['-c', `cat > '${ask.terminal}'`] });
    terminals.push(terminal);
    terminal.show(false);
  }
  if (ask.closeTerminals) {
    for (const t of terminals.splice(0)) t.dispose();
    await vscode.commands.executeCommand('workbench.action.closePanel');
  }
  // What a copy must replace, so that an answer read from the clipboard is the place's own.
  if (ask.copy !== undefined) await vscode.env.clipboard.writeText(String(ask.copy));
  if (ask.wait) await sleep(ask.wait);
  if (ask.wrap) return wrap();
  if (ask.clipboard) return { clipboard: await vscode.env.clipboard.readText(), ...state() };
  return state();
}

exports.activate = (context) => {
  const dir = process.env.HUB_REVIEW_PROBE;
  if (!dir) return;
  context.subscriptions.push(vscode.commands.registerCommand('hubReviewProbe.reportFocus', (where) => (focus = { where: String(where), at: Date.now() })));
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const asks = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.ask')) : [];
      for (const ask of asks.sort((a, b) => parseInt(a, 10) - parseInt(b, 10))) {
        let answer;
        try {
          const said = JSON.parse(fs.readFileSync(path.join(dir, ask), 'utf8'));
          fs.rmSync(path.join(dir, ask));
          answer = await look(said);
        } catch (err) {
          answer = { error: String(err && err.stack ? err.stack : err) };
        }
        // (written whole under another name first: the test never reads half an answer)
        const out = path.join(dir, `${ask.slice(0, -4)}.json`);
        fs.writeFileSync(`${out}.part`, JSON.stringify(answer));
        fs.renameSync(`${out}.part`, out);
      }
    } catch {
      // the folder is gone: the run is over
    } finally {
      busy = false;
    }
  }, 80);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });
};
