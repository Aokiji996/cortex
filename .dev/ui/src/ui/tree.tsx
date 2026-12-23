// The side menu's projects: a row per project (the fold chevron, its name, `problem N` while
// questions of it wait for master's answer, a dot when something of it waits to be sent, what waits
// there), and under an unfolded project its worktrees, then its merged docs.
//
// A worktree's row (`WorktreeBranch`): the chevron folds its tree, the name opens the worktree's
// page; then the type of the agent that holds it (`cc`, `cx`, `ag`; a warning where nobody does),
// `problem N` for the questions asked from it, a mark while its holder has not read what master
// sent, and how many of its items wait. Unfolded, its own `openspec` folder as a tree, the files in
// review with their marks, and after it the worktree's one code review, the `vscode` row, which
// opens VS Code on the worktree's folder. The merged docs (`docs`, the main checkout's `openspec`
// folder) are a tree to read: nothing in it is in review, so it carries no mark.
//
// A tree (`SpecTree`): `changes/` first of the folders, then `specs/`, then `ideas/`, then the
// others; the open file marked. Every folder stands folded until master unfolds it; what he
// unfolded stays unfolded and what he folded again stays folded, kept in this browser. The rows
// down to the place shown (the worktree's row, the folders above the open file or a folder's grid)
// are unfolded by the tree itself and stay unfolded afterwards, kept as the ones master unfolded;
// master may fold one of them, which holds until he goes to another place. A module of `specs/` is
// a page: the chevron folds the folder, the icon and the name open the module's doc (the book
// icon), with the folder unfolded. Under the menu the legend says what the marks mean. Any file of
// a tree opens: in review, its review; not in review, the same viewer read only.
//
// | Mark | Says |
// |---|---|
// | a ring | waits for master; struck through: a deletion that waits |
// | a back arrow | commented, waits for the agent |
// | a check | approved (the row dimmed) |
// | a book | evidence: read, not decided on, in no count |
// | a warning after the name | no check stands on it, where the hub's gate wants one |
// | a dot after the name | master's comment, reject or approval on it waits for the Send |
//
// A picture, a text that is no doc and a file the page does not draw carry their own mark beside
// their name (the last greyed); a folder holding pictures has its grid ("Pictures · 6"); a folder
// of a worktree with files waiting has "Approve all" (one press arms it, a second approves them in
// one request).
import { shortPath, shortPaths } from '../paths.ts';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { factsOf, noCheckStands, NO_CHECK_LONG } from '../facts.ts';
import { vscodeLink } from '../inbox.ts';
import { docPathOf, treeKey, worktreeOf } from '../names.ts';
import { problemsOf } from '../problems.ts';
import { damageOf, picturedFolders } from '../pictures.ts';
import { drafts, type KeptMap } from '../drafts.ts';
import { unsentOf, waitingIn as waitingToSend, waitingWords } from '../send.ts';
import type { State, Store } from '../store.ts';
import { plural } from '../text.ts';
import { approvableIn, buildTree, dirUnfolded, emptyTree, foldKey, markOf, nameOf, specPages, typeOf, waitingIn, wayTo, worktreeWaits, type Entry, type TreeNode } from '../tree.ts';
import type { Project, Worktree } from '../types.ts';
import { holderWords, unreadWords } from '../worktrees.ts';
import { Icon } from './icons.tsx';
import { href, Name, VsCodeIcon } from './parts.tsx';
import { ProblemChip } from './problems.tsx';

function MarkIcon({ e }: { e: Entry }) {
  if (e.item?.state === 'evidence' || (!e.item && e.file?.evidence)) return <span class="st st-evidence"><Icon n="book" /></span>;
  const m = markOf(e.item).mark;
  if (m === 'review') return <span class="st"><span class="dot dot-review" /></span>;
  if (m === 'commented') return <span class="st st-sentback"><Icon n="back" /></span>;
  if (m === 'approved') return <span class="st st-approved"><Icon n="check" /></span>;
  return <span class="st st-none" />;
}

/** One project of the side menu: its row, and, unfolded, its worktrees and its merged docs. */
export function ProjectBranch({ p, need, s, store }: { p: Project; need: number; s: State; store: Store }) {
  const open = !!s.unfolded[p.id], r = s.route, list = s.worktrees[p.id];
  void s.draftsAt;                                       // the send dot follows the drafts of every tab
  const send = waitingToSend(p.id, p.held ?? 0);
  return <div class="proj-branch" data-project={p.id}>
    <div class="proj-row proj-item" data-project={p.id} data-gone={p.there === false ? '' : undefined} aria-current={r.view === 'project' && r.project === p.id ? 'true' : undefined}>
      <button type="button" class="proj-fold" aria-expanded={open} aria-label={`${open ? 'Fold' : 'Unfold'} ${p.id}`} onClick={() => store.toggleProject(p.id)}><Icon n="chev" cls="chev" /></button>
      <a class="proj-open" href={href({ view: 'project', project: p.id })} title={`${p.id}: ${need ? `${plural(need, 'thing')} wait${need === 1 ? 's' : ''} for you` : 'nothing waits for you'}`}><Name text={p.id} /></a>
      <ProblemChip project={p.id} list={problemsOf(s.inbox, p.id)} />
      {send.count > 0 && <span class="send-dot" data-send={send.count} title={`${waitingWords(send).replace(/ · /g, ', ')} waiting to be sent`} aria-label={`${waitingWords(send)} waiting to be sent`} />}
      {need ? <span class="need" aria-label={`${plural(need, 'thing')} wait for you`}>{need}</span> : null}
    </div>
    {open && <div class="tree-group">
      {(list ?? []).map((w) => <WorktreeBranch key={w.name} project={p.id} w={w} s={s} store={store} />)}
      <DocsBranch project={p.id} s={s} store={store} />
    </div>}
  </div>;
}

/** The worktree of the place shown, when that place is of this project: its page, a file of it, or a grid of it. */
function shownWorktree(s: State, project: string): string | null {
  const r = s.route;
  if (r.view === 'worktree' && r.project === project) return r.worktree;
  if (r.view === 'grid' && r.project === project) return r.worktree;
  if (r.view === 'item' && r.project === project) return worktreeOf(r.item);
  return null;
}

/** One worktree under its project: its row, and, unfolded, its own tree. The place shown unfolds it by itself. */
function WorktreeBranch({ project, w, s, store }: { project: string; w: Worktree; s: State; store: Store }) {
  const key = foldKey(project, w.name), here = shownWorktree(s, project) === w.name;
  const folded = !dirUnfolded(!!s.dirs[key], here, !!s.shut[key]);
  useEffect(() => { if (here) store.keepWay(project, w.name, ['']); }, [project, w.name, here, s.shut]);
  const r = s.route, current = r.view === 'worktree' && r.project === project && r.worktree === w.name;
  const asked = problemsOf(s.inbox, project, w.name), unread = unreadWords(w);
  const what = [holderWords(w), w.waits ? `${plural(w.waits, 'item')} wait${w.waits === 1 ? 's' : ''} for you` : '', unread, w.settled ? 'settled: all approved and sent' : ''].filter(Boolean).join(' · ');
  return <div class="wt-branch" data-worktree={w.name}>
    <div class="tree-item ft-row ft-wt" style="--d:0" data-worktree={w.name} data-folded={folded ? '' : undefined} data-settled={w.settled ? '' : undefined} aria-current={current ? 'true' : undefined}>
      <button type="button" class="ft-fold" aria-expanded={!folded} aria-label={`${folded ? 'Unfold' : 'Fold'} the worktree ${w.name}`} title={`${folded ? 'Unfold' : 'Fold'} ${w.name}`}
        onClick={() => store.toggleFolder(project, w.name, '', !folded)}><Icon n="chev" cls="chev" /></button>
      <a class="ft-open" href={href({ view: 'worktree', project, worktree: w.name })} title={`The worktree ${w.name}: ${what}`} onClick={() => store.showWay()}>
        <span class="st"><Icon n="branch" /></span><span class="nm"><Name text={w.name} /></span>
      </a>
      {w.holder ? <span class="wt-holder cap" data-client={w.holder.client} title={`Held by ${holderWords(w)}`}>{w.holder.client}</span>
        : <span class="wt-holder wt-nobody" title="Nobody holds this worktree: what you send waits for the agent that takes it"><Icon n="alert" /><span class="vh">Nobody holds it</span></span>}
      {asked.length > 0 && <ProblemChip project={project} list={asked} worktree={w.name} />}
      {w.unread > 0 && <span class="wt-unread" data-unread={w.unread} title={unread} aria-label={unread} />}
      {w.waits > 0 && <span class="wait">{w.waits}</span>}
    </div>
    {!folded && <SpecTree project={project} worktree={w.name} s={s} store={store} depth={1} />}
  </div>;
}

/** The merged docs under their project: the row `docs`, and, unfolded, the main checkout's `openspec` folder as a tree. */
function DocsBranch({ project, s, store }: { project: string; s: State; store: Store }) {
  const key = foldKey(project, ''), here = shownWorktree(s, project) === '';
  const folded = !dirUnfolded(!!s.dirs[key], here, !!s.shut[key]);
  useEffect(() => { if (here) store.keepWay(project, '', ['']); }, [project, here, s.shut]);
  return <div class="wt-branch docs-branch" data-docs="">
    <button type="button" class="tree-item ft-row ft-folder ft-docs" style="--d:0" data-docs="" aria-expanded={!folded}
      title="The merged docs: the main checkout's openspec folder, read only" onClick={() => store.toggleFolder(project, '', '', !folded)}>
      <Icon n="chev" cls="chev" /><span class="st"><Icon n="book" /></span><span class="nm">docs</span><span class="cap muted ft-docs-what">merged</span>
    </button>
    {!folded && <SpecTree project={project} worktree="" s={s} store={store} depth={1} />}
  </div>;
}

/** One `openspec` folder as a tree, or a line that says why there is none: a worktree's, with the marks of its files in
 *  review and its code review after it, or with no `worktree` the merged docs, read only. `depth`: how deep its first
 *  rows stand. */
export function SpecTree({ project, worktree, s, store, depth = 0 }: { project: string; worktree: string; s: State; store: Store; depth?: number }) {
  const key = treeKey(project, worktree), tree = s.trees[key], items = s.items[project], failed = s.treeFailed[key];
  const w = worktree ? s.worktrees[project]?.find((x) => x.name === worktree) : undefined;
  const root = useMemo(() => (tree ? buildTree(tree.files, items ?? [], worktree) : null), [tree, items, worktree]);
  const grids = useMemo(() => picturedFolders(tree?.files ?? []), [tree]);
  const pages = useMemo(() => (root ? specPages(root) : new Map<string, string>()), [root]);
  const r = s.route, mine = shownWorktree(s, project) === worktree;
  const openName = mine && r.view === 'item' ? r.item : null, openGrid = mine && r.view === 'grid' ? r.folder : null;
  const kept = useMemo(() => drafts.all(), [s.draftsAt]);      // what waits to be sent, read once per change of the drafts
  // the folders the place shown unfolds by itself: down to the open file, to the grid's folder
  const way = useMemo(() => wayTo({ doc: openName ? docPathOf(openName) : null, grid: openGrid }), [openName, openGrid]);
  // a folder the place shown unfolded stays unfolded when master goes on: it is kept as one he unfolded himself
  const folders = useMemo(() => { const out = new Set<string>(); const walk = (n: TreeNode) => { if (n.path) out.add(n.path); n.dirs.forEach(walk); }; if (root) walk(root); return out; }, [root]);
  useEffect(() => { const on = [...way].filter((p) => folders.has(p)); if (on.length) store.keepWay(project, worktree, on); }, [project, worktree, way, folders, s.shut]);
  const what = worktree ? `${worktree}'s openspec folder` : 'The merged docs';
  const code = worktree ? <CodeRow project={project} worktree={worktree} w={w} items={items} depth={depth} /> : null;
  if (!tree || !root) return <>{failed ? <div class="side-empty side-failed" role="alert">{what} could not be read: {shortPaths(failed)}</div>
    : <div class="side-empty">Reading {worktree ? `${worktree}'s openspec folder` : 'the merged docs'}…</div>}{code}</>;

  const rows = (n: TreeNode, at: number): ComponentChildren => <>
    {n.files.map((e) => <FileRow key={e.path} project={project} e={e} depth={at} open={openName === e.name} kept={kept} />)}
    {n.dirs.map((d) => {
      const fk = foldKey(project, worktree, d.path), folded = !dirUnfolded(!!s.dirs[fk], way.has(d.path), !!s.shut[fk]);
      const waits = waitingIn(d), pics = grids.get(d.path) ?? 0, doc = pages.get(d.path);
      return <div key={d.path} class="ft-dir" style={`--d:${at}`}>
        <div class="ft-line">
          {doc ? <PageRow project={project} worktree={worktree} d={d} depth={at} folded={folded} w={waits} doc={doc} here={openName === doc} store={store} />
          : <button type="button" class="tree-item ft-row ft-folder" style={`--d:${at}`} data-path={d.path} aria-expanded={!folded}
            title={`${d.path}/${waits ? `: ${plural(waits, 'file')} wait${waits === 1 ? 's' : ''} for you` : ''}`} onClick={() => store.toggleFolder(project, worktree, d.path, !folded)}>
            <Icon n="chev" cls="chev" /><span class="nm"><Name text={`${d.name}/`} /></span>
            {waits > 0 && <span class="wait">{waits}</span>}
          </button>}
          {pics > 0 && <a class="ft-grid" data-grid={d.path} href={href({ view: 'grid', project, worktree, folder: d.path })} aria-current={openGrid === d.path ? 'true' : undefined}
            title={`Pictures · ${pics}: ${d.path}/ as a grid`} aria-label={`Pictures · ${pics}`}><Icon n="grid" /><span>{pics}</span></a>}
          {waits > 0 && <FolderApproval key={`${key}\u001f${d.path}`} project={project} node={d} kept={kept} s={s} store={store} />}
        </div>
        {!folded && rows(d, at + 1)}
      </div>;
    })}
  </>;

  return <div class="docs-tree" data-project={project} data-worktree={worktree}>
    {failed && <div class="side-empty side-failed" role="alert">{what} could not be read: {shortPaths(failed)}</div>}
    {emptyTree(root) ? <div class="side-empty">{tree.exists ? 'No docs yet.' : `The folder is not there: ${shortPath(tree.docs)}`}</div>
      : <div class="ftree">{rows(root, depth)}</div>}
    {tree.truncated && <div class="side-empty">The folder holds more files than are listed here.</div>}
    {code}
  </div>;
}

/** A module of `specs/`, a folder that is a page: its name opens the module's doc (the book icon). The chevron folds
 *  and unfolds the folder and goes nowhere; a press on the icon or the name opens the doc, whose folder stands unfolded
 *  while it is shown (a press on the row of the page already shown unfolds what master folded on the way to it). `w`:
 *  how many files wait inside. `here`: its doc is the one shown. */
function PageRow({ project, worktree, d, depth, folded, w, doc, here, store }: { project: string; worktree: string; d: TreeNode; depth: number; folded: boolean; w: number; doc: string; here: boolean; store: Store }) {
  return <div class="tree-item ft-row ft-folder ft-page" style={`--d:${depth}`} data-path={d.path} data-spec={d.name}
    data-folded={folded ? '' : undefined} aria-current={here ? 'true' : undefined}>
    <button type="button" class="ft-fold" aria-expanded={!folded} aria-label={`${folded ? 'Unfold' : 'Fold'} ${d.path}/`} title={`${folded ? 'Unfold' : 'Fold'} ${d.path}/`}
      onClick={() => store.toggleFolder(project, worktree, d.path, !folded)}><Icon n="chev" cls="chev" /></button>
    <a class="ft-open" href={href({ view: 'item', project, item: doc })} title={`The spec ${d.name}: ${docPathOf(doc)}${w ? ` · ${plural(w, 'file')} wait${w === 1 ? 's' : ''} for you` : ''}`}
      onClick={() => store.showWay()}>
      <span class="st"><Icon n="book" /></span><span class="nm"><Name text={d.name} /></span>{w > 0 && <span class="wait">{w}</span>}
    </a>
  </div>;
}

/** One file of the tree: its mark, its name, its own mark by type, and after the name the warning where no check stands
 *  and the dot of what waits to be sent. */
function FileRow({ project, e, depth, open, kept }: { project: string; e: Entry; depth: number; open: boolean; kept: KeptMap }) {
  const k = markOf(e.item), type = typeOf(e), gone = !!e.item?.gone, evidence = e.item?.state === 'evidence' || (!e.item && !!e.file?.evidence);
  const what = type === 'image' ? 'a picture' : type === 'text' ? 'a text' : type === 'other' ? 'not drawn by the page' : '';
  const facts = e.item ? factsOf(e.item).filter((f) => f.mark !== 'gone').map((f) => f.words) : [];
  // a file not in review holds master's unsent comments too: evidence, a paper's source
  const unsent = e.item || e.file ? unsentOf(project, e.name, kept) : 0, held = !!e.item?.held;
  const nocheck = !!e.item && noCheckStands(e.item);
  const toSend = unsent ? `${plural(unsent, 'comment')} of yours wait${unsent === 1 ? 's' : ''} for the Send` : held ? 'your approval waits for the Send' : '';
  const words = [evidence ? 'evidence: read, not decided on' : k.words, ...facts.filter((f) => f !== 'Read, not decided on'), toSend].filter(Boolean).join('; ');
  return <a class="tree-item ft-row ft-file" style={`--d:${depth}`} data-path={e.path} data-mark={evidence ? 'evidence' : k.mark} data-type={type}
    href={href({ view: 'item', project, item: e.name })} aria-current={open ? 'true' : undefined}
    data-settled={k.settled || evidence ? '' : undefined} data-gone={gone ? '' : undefined} data-send={toSend ? '' : undefined}
    title={`${e.path}: ${what ? `${what}, ` : ''}${words}`}>
    <MarkIcon e={e} /><span class="nm"><Name text={nameOf(e.path)} /></span>
    {what && <span class="ft-type" aria-hidden="true"><Icon n={type === 'image' ? 'image' : type === 'text' ? 'text' : 'file'} /></span>}
    {nocheck && <span class="ft-nocheck" title={NO_CHECK_LONG}><Icon n="alert" /><span class="vh">No check stands on it</span></span>}
    {toSend && <span class="ft-send" aria-label={toSend} />}
  </a>;
}

/** A worktree's one code review, the row `vscode` after its tree: a press opens VS Code on the worktree's folder. It
 *  says how many code files wait, that they are back with the agent, or that the worktree is settled. Nothing while
 *  the hub has not answered the worktree's folder. */
function CodeRow({ project, worktree, w, items, depth }: { project: string; worktree: string; w: Worktree | undefined; items: State['items'][string] | undefined; depth: number }) {
  if (!w) return null;
  const waits = worktreeWaits(items, [worktree]).get(worktree), back = waits === null, settled = !back && w.settled;
  const title = back ? `${worktree}: its code was sent back, and is with the agent. The number returns when all of it is ready for review again.`
    : `Open the code review of the worktree ${worktree} in VS Code${waits ? `: ${plural(waits, 'code file')} wait${waits === 1 ? 's' : ''} for you` : ''}${settled ? '. All approved and sent' : ''}`;
  return <div class="ftree code-rows" data-project={project}><a class="tree-item ft-row ft-code" style={`--d:${depth}`} data-worktree={worktree} href={vscodeLink(w.path)} data-back={back ? '' : undefined}
    data-settled={back || waits ? undefined : ''} data-merged={settled ? '' : undefined} title={title}>
    <span class="st"><VsCodeIcon /></span><span class="nm">vscode</span>
    {settled && <span class="ft-merged cap">settled</span>}
    {back && <span class="st st-sentback"><Icon n="back" /><span class="vh">Sent back, with the agent</span></span>}
    {waits ? <span class="wait">{waits}</span> : null}
  </a></div>;
}

/** Approve all (14): beside a folder of a worktree with files waiting. A press arms it ("Approve all 4 files in changes/add-head"), a second
 *  press, at least 400 ms later, approves them in one request ("Yes, approve 4 files"; "2 of them without a check"
 *  where the hub's gate wants one). Armed, the pictures among them are looked at (their bytes, as a picture's own review looks at
 *  them): one that is cut short or damaged is approved like any other file, by its hash, and the confirmation says how
 *  many are so ("1 picture could not be drawn"); the second press waits for that look. Escape, a press elsewhere,
 *  leaving the place or a change of the files disarms it. A refusal names the file and approves none. */
function FolderApproval({ project, node, kept, s, store }: { project: string; node: TreeNode; kept: KeptMap; s: State; store: Store }) {
  const files = approvableIn(node, (p) => unsentOf(project, p, kept)), paths = files.map((f) => `${f.item}\u001f${f.hash ?? ''}`).join('\n');
  const [armed, arm] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null), shown = useRef(0);
  const key = `many:${project}`, busy = !!s.busy[key];
  const [mine, setMine] = useState(false);
  // the pictures among the files, looked at once it is armed: how many could not be drawn (null while looking)
  const pictures = files.filter((f) => f.kind === 'image' && !f.gone);
  const [undrawn, setUndrawn] = useState<number | null>(null);
  useEffect(() => {
    if (armed === null || !pictures.length) { setUndrawn(null); return; }
    let live = true;
    setUndrawn(null);
    void Promise.all(pictures.map(async (f) => {
      try { return (await damageOf(new Uint8Array((await store.api.fileBytes(project, f.item)).bytes))) !== null; } catch { return true; }
    })).then((bad) => { if (live) setUndrawn(bad.filter(Boolean).length); });
    return () => { live = false; };
  }, [armed]);
  useLayoutEffect(() => {
    if (armed === null) return;
    shown.current = performance.now();
    const outside = (e: Event) => { if (!button.current?.contains(e.target as Node)) arm(null); };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); arm(null); } };
    const leave = () => arm(null);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('hashchange', leave);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('hashchange', leave);
    };
  }, [armed]);
  useEffect(() => { if (armed !== null && armed !== paths) arm(null); }, [paths]);      // what waits changed: armed anew
  if (!files.length) return null;
  const unchecked = files.filter(noCheckStands).length;
  const looked = pictures.length ? undrawn : 0;
  const said = [unchecked ? `${unchecked} of them without a check` : '',
    looked === null ? `looking at ${pictures.length === 1 ? 'its picture' : `its ${pictures.length} pictures`}…` : looked ? `${plural(looked, 'picture')} could not be drawn` : ''].filter(Boolean).join('; ');
  const label = busy && mine ? `Approving ${plural(files.length, 'file')}…`
    : armed !== null ? `Yes, approve ${plural(files.length, 'file')}${said ? ` (${said})` : ''}`
    : `Approve all ${plural(files.length, 'file')} in ${node.path}`;
  const press = async () => {
    if (busy) return;
    if (armed === null) { arm(paths); return; }
    if (performance.now() - shown.current < 400) return;      // a double click arms and approves nothing
    if (looked === null) return;                             // its pictures are still being looked at
    setMine(true);
    const ok = await store.approveMany(project, files.map((f) => ({ item: f.item, hash: f.gone ? 'gone' : f.hash ?? '' })));
    setMine(false);
    arm(null);
    if (ok) store.notify('ok', `Approved ${plural(files.length, 'file')} in ${node.path}: not sent yet.`);
    else if (store.state.refused[key]) store.notify('err', `${store.state.refused[key]!.replace(/\.$/, '')}. Nothing in ${node.path} was approved.`);
  };
  return <>
    <button ref={button} type="button" class="icon-btn ft-approve" data-folder={node.path} aria-label={label} title={label} data-undrawn={armed !== null && looked !== null ? looked : undefined}
      data-expanded={armed !== null || (busy && mine) ? '' : undefined} disabled={busy}
      onClick={() => void press()}>{armed !== null || (busy && mine) ? label : <Icon n="check" />}</button>
  </>;
}

/** What the marks of the tree mean. */
export function TreeLegend() {
  return <div class="ft-legend" aria-label="What the marks mean">
    <span><span class="st"><span class="dot dot-review" /></span>needs review</span>
    <span><span class="st st-sentback"><Icon n="back" /></span>commented</span>
    <span><span class="st st-approved"><Icon n="check" /></span>approved</span>
    <span title="A deleted file that waits for you: approve the deletion, or comment on what it held"><span class="st"><span class="dot dot-review" /></span><s class="lg-gone">deleted</s></span>
    <span title="Records of experiments and findings: read, not decided on"><span class="st st-evidence"><Icon n="book" /></span>evidence</span>
    <span title="No agent's check stands on the file as it is now, where the hub's gate wants one"><span class="ft-nocheck"><Icon n="alert" /></span>no check</span>
    <span title="Your comment, reject or approval on it waits for the Send"><span class="ft-send" />waits for Send</span>
    <span><span class="st"><VsCodeIcon /></span>code</span>
    <span title="What you sent about the worktree and its holder has not read"><span class="wt-unread" />not read by the holder</span>
  </div>;
}
