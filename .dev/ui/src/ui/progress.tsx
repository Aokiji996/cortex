// Progress (`#/progress`): every merged progress page, by project and date, newest first, and one of them drawn
// (`#/progress/<project>/<page>`) with its components. The pages are the files `progress/<project>/<page>.md` of the
// main checkout's `openspec` folder of the project `progress`: what came from worktrees master approved. Reading only:
// nothing here is an item, so there is no comment and no decision; a page in review is in its worktree's review, as
// every document. The list is read when the view opens, on a return to the tab, and every 15 s while it is shown.
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { DocContext } from '../markdown.ts';
import { docName } from '../names.ts';
import { pagePath, PROGRESS, progressPages, type ProgressGroup } from '../progress.ts';
import type { State, Store } from '../store.ts';
import { TEXT_LIMIT } from '../store.ts';
import type { Tree } from '../types.ts';
import { Icon } from './icons.tsx';
import { NameLine } from './review-head.tsx';
import { useSize } from './size.ts';
import { Empty, href, Name } from './parts.tsx';
import { DocView } from './viewers/doc.tsx';

/** How often the list is read again while it is shown. */
const EVERY = 15_000;

/** The merged docs of the project `progress`, read while a Progress view is shown. */
function useProgressTree(store: Store): { tree: Tree | null; failed: string } {
  const [read, setRead] = useState<{ tree: Tree | null; failed: string }>({ tree: null, failed: '' });
  useEffect(() => {
    let live = true;
    const look = () => {
      if (document.visibilityState === 'hidden') return;
      void store.api.tree(PROGRESS).then(
        (tree) => { if (live) setRead((was) => (JSON.stringify(was.tree) === JSON.stringify(tree) && !was.failed ? was : { tree, failed: '' })); },
        (e: unknown) => { if (live) setRead({ tree: null, failed: e instanceof Error ? e.message : String(e) }); });
    };
    look();
    const t = window.setInterval(look, EVERY);
    document.addEventListener('visibilitychange', look);
    return () => { live = false; window.clearInterval(t); document.removeEventListener('visibilitychange', look); };
  }, [store]);
  return read;
}

export function ProgressView({ project, page, s, store }: { project?: string; page?: string; s: State; store: Store }) {
  const { tree, failed } = useProgressTree(store);
  const groups = useMemo(() => progressPages(tree?.files ?? []), [tree]);
  if (project && page) return <ProgressPageView key={`${project}/${page}`} project={project} page={page} groups={groups} tree={tree} store={store} />;
  const known = s.projects.find((p) => p.id === PROGRESS);
  return <section class="view progress-view" aria-label="Progress">
    <div class="titlerow"><div class="crumb"><Icon n="list" /><b>Progress</b><span class="cap muted">what is merged, newest first</span></div></div>
    <div class="scroll"><div class="list">
      {failed ? (known?.there === false || !known
          ? <Empty icon="list" title="No progress project" text="The pages are read from the project progress in 03-present, which is not there." />
          : <p class="side-empty side-failed" role="alert">The progress pages could not be read: {failed}</p>)
        : !tree ? <p class="empty-note" role="status">Reading the progress pages…</p>
        : !groups.length ? <p class="empty-note">No progress page is merged yet. A page in review is in its worktree, under the project progress.</p>
        : groups.map((g) => <section key={g.project} class="progress-group" data-project={g.project} aria-label={g.project}>
            <h2 class="eyebrow">{g.project} · {g.pages.length}</h2>
            <div class="ftree">{g.pages.map((p) => <a key={p.path} class="tree-item ft-row ft-file" data-path={p.path} title={p.path}
              href={href({ view: 'progress', project: p.project, page: p.name })}><span class="st st-none" /><span class="nm"><Name text={p.name} /></span></a>)}</div>
          </section>)}
      {tree?.truncated && <p class="side-empty">The folder holds more files than are listed here.</p>}
    </div></div>
  </section>;
}

/** What was read of a page. */
type Read = { status: 'loading' } | { status: 'failed'; why: string } | { status: 'ready'; text: string };

function ProgressPageView({ project, page, groups, tree, store }: { project: string; page: string; groups: ProgressGroup[]; tree: Tree | null; store: Store }) {
  const path = pagePath(project, page), item = docName('', path), line = useSize() === 'medium';
  const listed = tree?.files.find((f) => f.path === path);
  const [read, setRead] = useState<Read>({ status: 'loading' });
  useEffect(() => {
    let live = true;
    void store.api.docBytes(PROGRESS, item).then((f) => {
      if (!live) return;
      if (f.bytes.byteLength > TEXT_LIMIT) setRead({ status: 'failed', why: 'It is larger than the 5 MB the page draws.' });
      else setRead({ status: 'ready', text: new TextDecoder('utf-8').decode(f.bytes) });
    }, (e: unknown) => { if (live) setRead({ status: 'failed', why: e instanceof Error ? e.message : String(e) }); });
    return () => { live = false; };
  }, [item, listed?.modified_at, listed?.size]);

  const files = useMemo(() => new Set((tree?.files ?? []).map((f) => f.path)), [tree]);
  const ctx: DocContext = useMemo(() => ({
    path, files,
    assetUrl: (w) => store.api.assetUrl(PROGRESS, item, w, false),
    // a link to another merged progress page stays in this view; any other file of the merged docs opens as one
    routeTo: (p) => {
      const m = /^progress\/([^/]+)\/([^/]+)\.md$/i.exec(p);
      return m ? href({ view: 'progress', project: m[1]!, page: m[2]! }) : href({ view: 'item', project: PROGRESS, item: docName('', p) });
    },
    present: { mediaBase: store.api.mediaBase(PROGRESS, project), mediaUrl: (rel) => store.api.mediaUrl(PROGRESS, project, rel, '') },
  }), [path, files, store, item, project]);

  // the pages of this project, newest first: the one before in the list is newer
  const mine = groups.find((g) => g.project === project)?.pages ?? [], at = mine.findIndex((p) => p.name === page);
  const newer = at > 0 ? mine[at - 1] : undefined, older = at >= 0 ? mine[at + 1] : undefined;
  const step = (p: typeof newer, label: string, act: string) => p
    ? <a class="btn btn-ghost btn-sm" data-act={act} href={href({ view: 'progress', project: p.project, page: p.name })} title={p.name}>{label}</a>
    : <span class="btn btn-ghost btn-sm" aria-disabled="true" data-act={act}>{label}</span>;
  return <section class="view review progress-page" data-progress={path} data-kind="markdown" data-ro="" data-ready={read.status === 'ready' ? '' : undefined}>
    <div class="titlerow" data-line={line ? '' : undefined}><a class="btn btn-ghost btn-sm" href={href({ view: 'progress' })}><Icon n="back" />Progress</a>
      {line ? <NameLine icon="list" at={`${project} · `} name={page} /> : <div class="crumb"><Icon n="list" /><b class="crumb-item" title={path}><Name text={project} /> · <Name text={page} /></b></div>}
      {!line && <span class="spacer" />}{step(newer, 'Newer', 'newer')}{step(older, 'Older', 'older')}
      <span class="pill state" data-state="none">Read only</span></div>
    <div class="rv-body"><div class="rv-main"><div class="rv-pane rv-doc"><div class="pane-scroll">
      {read.status === 'loading' ? <p class="cap muted rv-loading" role="status">Reading {page}…</p>
        : read.status === 'failed' ? <Empty icon="alert" title="It cannot be shown" text={read.why} />
        : <DocView text={read.text} before={null} ctx={ctx} pictures={store.api.assetUrl(PROGRESS, item, '', false)} marks={[]} onPlaced={() => undefined} />}
    </div></div></div></div>
  </section>;
}
