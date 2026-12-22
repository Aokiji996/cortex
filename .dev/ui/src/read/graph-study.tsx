// Math and Learn as one graph, shown by both: the math folders and the lessons with their chapters, the topics that have no
// chapter yet, and the papers under them all (read/graph-data.ts `studyGraph`). Math's address names a folder in the
// middle by `?dir=`, Learn's a lesson by its path; a place of the other one stands in `?at=`, so going from a lesson to a
// folder redraws the graph and leaves the page where it is. The list of a place is the list of the entry it belongs to.
import { useMemo, useRef } from 'preact/hooks';
import { ReadHead, ReadProblem, ReadStatus } from './common.tsx';
import { MATH_ROOT } from './data.ts';
import type { ReadProps } from './entries.tsx';
import { useLibraryProject } from './follow.ts';
import { studyGraph, STUDY_NAME } from './graph-data.ts';
import { useStudy } from './graph-read.ts';
import { entryHref, GraphPage, ViewSwitch } from './graph.tsx';
import { learnHref } from './learn-data.ts';
import { LEARN_ROOT, learnEntries } from './learn-outline.ts';
import { useFirstRow, useReadList } from './list.tsx';

const WORDS = { hub: 'Folders and lessons', none: 'Not written', begun: 'Being written', under: 'Written', done: 'Learnt', source: 'Papers' };

/** `entry`: the one that shows it; `place`: what that entry's own address names, '' for its top. */
export function StudyGraph({ store, s, route, entry, query, place }: ReadProps & { entry: 'math' | 'learn'; query: URLSearchParams; place: string }) {
  const parts = useStudy(store, s.conn), lib = useLibraryProject(store), list = useRef<HTMLDivElement>(null), title = entry === 'math' ? 'Math' : 'Learn';
  useReadList(list);
  useFirstRow(list);
  const written = (lib.worktrees ?? []).map((w) => w.name).join('\n'), p = parts.value, at = query.get('at') || place;
  const graph = useMemo(() => (p ? studyGraph(p, written.split('\n')) : null), [p, written]);
  const link = (id: string): string => {
    const q = new URLSearchParams(query);
    q.delete('at'); q.delete('dir');
    if (entry === 'learn' && id.startsWith(`${LEARN_ROOT}/`)) return learnHref(id, q.toString());
    if (id) q.set(entry === 'math' && id.startsWith(`${MATH_ROOT}/`) ? 'dir' : 'at', id);
    return entry === 'learn' ? learnHref('', q.toString()) : entryHref('math', q);
  };
  // the lists hold what is merged into the project: a place that only the vault holds has none, and its entry's top stands for it
  const back = () => {
    const q = new URLSearchParams(query), of = at.startsWith(`${LEARN_ROOT}/`) ? 'learn' : at.startsWith(`${MATH_ROOT}/`) ? 'math' : entry;
    q.delete('at'); q.delete('dir');
    if (of === 'math' && at && p?.chapters.some((c) => !c.vault && `${MATH_ROOT}/${c.path}`.startsWith(`${at}/`))) q.set('dir', at);
    const rest = of === 'learn' && p && learnEntries(p.project?.view).has(at) ? at.split('/').map(encodeURIComponent).join('/') : '';
    return { view: 'entry' as const, entry: of as 'math' | 'learn', ...(rest ? { rest } : {}), ...(q.size ? { query: q.toString() } : {}) };
  };
  return <section class="view read-view" aria-label={title} data-entry={entry}>
    <ReadHead title={title}><ViewSwitch store={store} kind={entry} route={route} graph list={back()} /></ReadHead>
    <div class="read-page read-graph-page" ref={list} tabIndex={-1}>
      {parts.error && !graph ? <ReadProblem>{parts.error}</ReadProblem>
        : !graph ? <ReadStatus>Reading the math and the lessons…</ReadStatus>
        : graph.nodes.size < 2 ? <ReadStatus>There is no math topic, no chapter and no lesson yet.</ReadStatus>
        : <GraphPage store={store} kind={entry} top={STUDY_NAME} find="Search math, lessons and papers" graph={graph} root={at} query={query} link={link} words={WORDS} />}
    </div>
  </section>;
}
