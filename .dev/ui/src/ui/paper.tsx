// "Paper": first on a project's page and on a worktree's, a row per worktree's document PDF, open for master's comments
// at any time (src/paper.ts). A row opens the PDF full width beside the comment margin. On the project's page, a paper
// the merged docs hold and no worktree does says so in one line.
import { buildOf, mergedPapers, paperName, papersOf, paperWords } from '../paper.ts';
import { treeKey } from '../names.ts';
import { entryOf } from '../send.ts';
import type { State, Store } from '../store.ts';
import { ago } from '../text.ts';
import type { Item } from '../types.ts';
import { Icon } from './icons.tsx';
import { href, Name, StatePill } from './parts.tsx';

/** `worktree`: the worktree's page, which shows its own paper alone and no line of the merged docs. */
export function PaperSection({ project, worktree, items, s, store }: { project: string; worktree?: string; items: readonly Item[]; s: State; store: Store }) {
  void s.draftsAt;
  const papers = papersOf(items).filter((x) => !worktree || x.worktree === worktree);
  const merged = worktree ? [] : mergedPapers(s.trees[treeKey(project, '')]?.files ?? []);
  if (!papers.length && !merged.length) return null;
  const builds = s.builds[project] ?? [];
  return <section class="group paper" data-group="paper" aria-label="Paper">
    <h2 class="eyebrow list-head">Paper{papers.length > 1 ? ` · ${papers.length}` : ''}</h2>
    {papers.length > 0
      ? <><p class="cap muted paper-note">Open for your comments at any time; it waits for no approval. The writer works each comment into its section.</p>
        <div class="rows">{papers.map((it) => {
          const to = { view: 'item', project, item: it.item } as const, unsent = entryOf(project, it.item).list.length;
          return <div class="row" key={it.item} data-type="paper" data-item={it.item} data-state={it.state}
            onClick={(e) => { if (!(e.target as Element).closest('button, a')) store.go(to); }}>
            <span class="kind-icon"><Icon n="pdf" /></span>
            <div class="row-main">
              <a class="row-open nm" href={href(to)} title={it.item}><Name text={paperName(it)} /></a>
              <span class="sub">{worktree ? null : <><span class="wt">{it.worktree}</span> · </>}{paperWords(it, unsent, ago, buildOf(it, builds))}</span>
            </div>
            <StatePill state={it.state} />
          </div>;
        })}</div></>
      : <p class="empty-note paper-none" role="note"><span class="mono">{merged.join(', ')}</span>{(s.worktrees[project]?.length ?? 0) === 0
        ? ': nobody holds this paper, so it takes no comment. The coordinator opens a change for it; its PDF is then open to your comments in that worktree.'
        : ': no worktree of it holds this paper as a document the hub builds, so none is open to your comments. The main checkout is never reviewed.'}</p>}
  </section>;
}
