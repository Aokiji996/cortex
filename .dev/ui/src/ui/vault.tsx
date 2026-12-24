// The vault (`#/vault`): the folder of master's notes, read only. The hub knows nothing of its
// layout, so the page names the folder it shows: the vault's top, or a folder master types in the
// box, kept in this browser. Its folders stand as a tree, every one folded until master unfolds it (kept in this
// browser with the other trees' folds, `dirs` of src/store.ts, under `foldKey('', 'vault', <folder>)`); coming back from
// a file, the folders on the way to it stand unfolded and its row is marked, and nothing else. A file opens at
// `#/vault/<path>` in the viewer of its kind (a markdown doc drawn, any other text as it is, a PDF, a
// picture), with no comment and no decision: nothing in the vault is an item. The one thing master
// changes there is the box of a task-list line of a markdown doc: a press on it asks the hub to tick
// or untick that line, which it does only while the line is still the one shown; the doc is then
// read again. The tree follows the hub's `vault.changed`.
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiFailure } from '../api.ts';
import type { DocContext } from '../markdown.ts';
import { resolvePath } from '../markdown.ts';
import { shortPath } from '../paths.ts';
import { isPicture } from '../pictures.ts';
import type { Open, State, Store } from '../store.ts';
import { TEXT_LIMIT } from '../store.ts';
import { isMd } from '../text.ts';
import { taskAt } from '../tasks.ts';
import { buildTree, emptyTree, foldKey, kindOfPath, nameOf, typeOf, type TreeNode } from '../tree.ts';
import type { TreeFile } from '../types.ts';
import { Icon } from './icons.tsx';
import { NameLine } from './review-head.tsx';
import { useSize } from './size.ts';
import { Empty, href, Name } from './parts.tsx';
import { DocView } from './viewers/doc.tsx';
import { OtherView } from './viewers/other.tsx';
import { PdfView } from './viewers/pdf.tsx';
import { PictureView } from './viewers/picture.tsx';
import { SourceView } from './viewers/source.tsx';

export function VaultView({ path, s, store }: { path: string; s: State; store: Store }) {
  // one file's view per path: a link from one note to another starts anew, so the note left is never drawn under the new name
  return path ? <VaultFile key={path} path={path} s={s} store={store} /> : <VaultTreeView s={s} store={store} />;
}

/** The file of the vault this tab showed last: coming back to the tree, the way to it is unfolded and its row marked. */
let lastFile = '';
/** The folders on the way to a file of the vault: `a/b/c.md` → `a`, `a/b`. */
export const vaultWay = (path: string): Set<string> => new Set(path.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/')));

function VaultTreeView({ s, store }: { s: State; store: Store }) {
  const v = s.vault, [typed, setTyped] = useState(v.root);
  useEffect(() => setTyped(v.root), [v.root]);
  const root = useMemo(() => (v.tree ? buildTree(v.tree.files, []) : null), [v.tree]);
  const shown = v.tree?.files.some((f) => f.path === lastFile) ? lastFile : '', way = vaultWay(shown), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (shown) box.current?.querySelector('.ft-file[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }); }, [shown, !!root]);
  const rows = (n: TreeNode, depth: number): ComponentChildren => <>
    {n.files.map((e) => <a key={e.path} class="tree-item ft-row ft-file" style={`--d:${depth}`} data-path={e.path} data-type={typeOf(e)} href={href({ view: 'vault', path: e.path })} title={e.path}
      aria-current={e.path === shown ? 'true' : undefined}>
      <span class="st st-none" /><span class="nm"><Name text={nameOf(e.path)} /></span></a>)}
    {n.dirs.map((d) => {
      const k = foldKey('', 'vault', d.path), unfolded = !!s.dirs[k] || (way.has(d.path) && !s.shut[k]);
      return <div key={d.path} class="ft-dir" style={`--d:${depth}`}>
        <div class="ft-line"><button type="button" class="tree-item ft-row ft-folder" style={`--d:${depth}`} data-path={d.path} aria-expanded={unfolded} title={`${d.path}/`}
          onClick={() => store.toggleFolder('', 'vault', d.path, unfolded)}><Icon n="chev" cls="chev" /><span class="nm"><Name text={`${d.name}/`} /></span></button></div>
        {unfolded && rows(d, depth + 1)}
      </div>;
    })}
  </>;
  return <section class="view vault-view" aria-label="Vault">
    <div class="titlerow"><div class="crumb"><Icon n="book" /><b>Vault</b>{v.tree && <span class="mono path" title={v.tree.vault}>{shortPath(v.tree.vault)}</span>}</div>
      <span class="spacer" />
      <form class="vault-root" onSubmit={(e) => { e.preventDefault(); store.setVaultRoot(typed); }}>
        <label class="cap muted" for="vaultRoot">Folder</label>
        <input id="vaultRoot" class="input mono" autocomplete="off" spellcheck={false} value={typed} placeholder="the vault's top"
          title="The folder of the vault to show, named from the vault's top; empty for the top itself. Enter shows it." onInput={(e) => setTyped(e.currentTarget.value)} />
        <button type="submit" class="btn btn-secondary btn-sm">Show</button>
      </form>
    </div>
    <div class="scroll"><div class="list">
      {v.failed ? <p class="side-empty side-failed" role="alert">The vault could not be read: {v.failed}</p>
        : !v.tree || !root ? <p class="empty-note" role="status">Reading the vault…</p>
        : !v.tree.exists ? <p class="empty-note">The vault has no folder {v.root || 'at its place'}.</p>
        : emptyTree(root) ? <p class="empty-note">No file here that the page draws. A link in the vault, such as a project's folder, is not followed: a project's docs are on its page.</p>
        : <div class="pv-tree-box vault-tree" ref={box}><div class="ftree">{rows(root, 0)}</div></div>}
      {v.tree?.truncated && <p class="side-empty">The folder holds more files than are listed here.</p>}
    </div></div>
  </section>;
}

/** What was read of a file of the vault. */
type Read = { status: 'loading' } | { status: 'failed'; why: string } | { status: 'ready'; bytes: ArrayBuffer; hash: string; text?: string };

function VaultFile({ path, s, store }: { path: string; s: State; store: Store }) {
  lastFile = path;
  const line = useSize() === 'medium';
  const listed = s.vault.tree?.files.find((f) => f.path === path);
  const kind = isPicture(path) || listed?.type === 'image' ? 'image' : kindOfPath(path) ?? (listed?.type === 'text' ? 'text' : 'other');
  const [read, setRead] = useState<Read>({ status: 'loading' }), [n, again] = useState(0), [busy, setBusy] = useState(false);
  useEffect(() => {
    if (kind === 'other') return;
    let live = true;
    void store.api.vaultBytes(path).then((f) => {
      if (!live) return;
      const text = kind === 'pdf' || kind === 'image' ? undefined : f.bytes.byteLength > TEXT_LIMIT ? undefined : new TextDecoder('utf-8').decode(f.bytes);
      if (kind !== 'pdf' && kind !== 'image' && text === undefined) setRead({ status: 'failed', why: 'It is larger than the 5 MB the page draws.' });
      else setRead({ status: 'ready', bytes: f.bytes, hash: f.hash, ...(text === undefined ? {} : { text }) });
    }, (e: unknown) => { if (live) setRead({ status: 'failed', why: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [path, kind, n, s.vaultAt, listed?.modified_at, listed?.size]);

  const files = useMemo(() => new Set((s.vault.tree?.files ?? []).map((f: TreeFile) => f.path)), [s.vault.tree]);
  const text = read.status === 'ready' ? read.text ?? '' : '';
  /** A press on a task-list line's box: the hub ticks or unticks that line when it is still the one shown. */
  const tick = async (e: MouseEvent) => {
    const box = (e.target as Element | null)?.closest?.('.cbx'), at = /^(\d+)-/.exec(box?.closest<HTMLElement>('li[data-l]')?.dataset.l ?? '');
    if (!box || !at || busy) return;
    const task = taskAt(text, Number(at[1]));
    if (!task) { store.notify('err', 'This box is not a task-list line of the file: it cannot be ticked from here.'); return; }
    setBusy(true);
    try {
      await store.api.vaultTick(path, task.line, task.was, !task.checked);
    } catch (err) {
      store.notify('err', err instanceof ApiFailure && err.status === 409 ? `The line changed since it was shown: ${err.message}` : err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      again((x) => x + 1);
    }
  };

  const back = <a class="btn btn-ghost btn-sm" href={href({ view: 'vault' })}><Icon n="back" />Vault</a>;
  const url = store.api.vaultUrl(path);
  const o: Open | null = read.status !== 'ready' ? null : { project: '', item: path, kind, status: 'ready', bytes: read.bytes, hash: read.hash, base: '', stale: false, ro: true, n };
  const ctx: DocContext = {
    path, files,
    assetUrl: (w) => store.api.vaultUrl(resolvePath(path, w) ?? w),
    routeTo: (p) => href({ view: 'vault', path: p }),
  };
  const body = kind === 'other' ? <OtherView name={path} size={listed?.size ?? 0} />
    : read.status === 'loading' ? <p class="cap muted rv-loading" role="status">Reading {nameOf(path)}…</p>
    : read.status === 'failed' ? <Empty icon="alert" title="It cannot be shown" text={read.why} />
    : kind === 'image' ? <PictureView o={o!} name={nameOf(path)} marks={[]} diff={false} say={(w) => store.notify('ok', w)} href={url} />
    : kind === 'pdf' ? <PdfView bytes={read.bytes} hash={read.hash} name={path} regions={[]} href={url} diff={false} />
    : isMd(path) ? <div class="vault-doc" data-busy={busy ? '' : undefined} onClick={(e) => void tick(e)}>
        <DocView text={text} before={null} ctx={ctx} pictures={store.api.vaultUrl('')} marks={[]} onPlaced={() => undefined} /></div>
    : <SourceView path={path} text={text} rows={null} marks={[]} onPlaced={() => undefined} />;
  return <section class="view review vault-file" data-vault={path} data-kind={kind} data-ro="" data-ready={read.status === 'ready' ? '' : undefined}>
    <div class="titlerow" data-line={line ? '' : undefined}>{back}{line ? <NameLine icon="book" at={path.slice(0, path.lastIndexOf('/') + 1)} name={nameOf(path)} />
      : <div class="crumb"><Icon n="book" /><b class="crumb-item" title={path}><Name text={path} /></b></div>}
      <span class="pill state" data-state="none">Read only</span></div>
    <div class="rv-body"><div class="rv-main"><div class={`rv-pane ${kind === 'pdf' ? 'rv-pdf' : kind === 'image' ? 'rv-picture' : 'rv-doc'}`}><div class="pane-scroll">{body}</div></div></div></div>
  </section>;
}
