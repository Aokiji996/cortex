// Math: the math chapters of the library project (`openspec/math/<category>/<Chapter>.md` of its main checkout), the
// categories as a tree with how many chapters each holds ("All chapters"), and a table of the chapters, Name and
// Folder; a name opens the chapter as the merged file, read only. A folder shown and a search stay in the address
// (`?dir=`, `?q=`); `?topic=` (a math topic a read proposed) says when it has no chapter yet, and asks the coordinator
// for it with one line. A chapter merged into the project shows within seconds (the hub's `items.changed`). As a graph
// (`?view=graph`) it stands in one with Learn (read/graph-study.tsx).
import type { RefObject } from 'preact';
import { useMemo, useRef, useState } from 'preact/hooks';
import { formatRoute } from '../route.ts';
import type { Store } from '../store.ts';
import { noCoordinator, problem } from './api.ts';
import { markAsked, useAsked } from './asked.ts';
import { ReadHead, ReadProblem, ReadStatus, ReadTree, readApi, useDocsChanged, useLoad, type Branch, type Loaded } from './common.tsx';
import { coordinatorWords, mathLine, notSentWords } from './coordinator.ts';
import { chapterDir, chapterName, chaptersOf, docHref, folderCounts, LIBRARY, libraryThere, MATH_ROOT, mathHref, mathWorktree } from './data.ts';
import type { ReadProps } from './entries.tsx';
import { StudyGraph } from './graph-study.tsx';
import { graphShown, ViewSwitch } from './graph.tsx';
import { useLibraryProject } from './follow.ts';
import { useFirstRow, useReadList } from './list.tsx';
import { readStyle } from './style.ts';
import type { DocsTree } from './types.ts';

readStyle();

/** Puts the search in the address, keeping the rest of it, without a step in the browser's history for each letter. */
function searchTo(store: Store, query: URLSearchParams, words: string): void {
  const q = new URLSearchParams(query);
  if (words) q.set('q', words); else q.delete('q');
  store.go({ view: 'entry', entry: 'math', ...(q.size ? { query: q.toString() } : {}) }, true);
}

/** A topic that has no chapter yet: says so, and asks the coordinator for the chapter with one line. While a worktree
 *  of the topic is there, the chapter is being written and nothing more is asked. */
function Topic({ store, topic }: { store: Store; topic: string }) {
  const lib = useLibraryProject(store), asked = useAsked();
  const [busy, work] = useState(false), [error, fail] = useState(''), lock = useRef(false);
  const name = topic.trim(), key = `math:${name.toLocaleLowerCase()}`;
  const worktree = name ? (lib.worktrees ?? []).find((w) => w.name === mathWorktree(name))?.name ?? '' : '';
  const ask = async () => {
    if (lock.current || !name) return;
    lock.current = true; work(true); fail('');
    try {
      await readApi(store).tell(LIBRARY, mathLine(name));
      markAsked(key, name);
      store.notify('ok', `The coordinator was asked for the math chapter ${name}.`);
    } catch (e) { fail(notSentWords(noCoordinator(e), problem(e))); }
    finally { lock.current = false; work(false); }
  };
  const none = !!lib.coordinator && !lib.coordinator.terminal;
  return <div class="read-topic" data-topic={name}>
    <ReadStatus>{name || 'This topic'} has no chapter yet.{worktree ? ' Its chapter is being written.' : key in asked ? ' The coordinator was asked for it from this tab.' : ''}</ReadStatus>
    {name && (worktree ? <a class="btn btn-secondary btn-sm" data-link="worktree" href={formatRoute({ view: 'worktree', project: LIBRARY, worktree })}>Open its worktree</a>
      : <><button type="button" class="btn btn-primary btn-sm" data-ask-chapter="" disabled={busy || none} onClick={() => void ask()}>{key in asked ? 'Ask again' : 'Ask for this chapter'}</button>{' '}
        <span class="cap muted" data-coordinator={lib.coordinator?.terminal ? 'named' : 'none'}>{coordinatorWords(lib.coordinator, 'chapters')}</span></>)}
    {error && <ReadProblem>{error}</ReadProblem>}
  </div>;
}

export default function MathView({ store, s, route }: ReadProps) {
  const query = useMemo(() => new URLSearchParams(route.query ?? ''), [route.query]);
  const dir = query.get('dir') ?? '', topic = query.get('topic');
  const there = libraryThere(s.projects);
  const tree = useLoad<DocsTree>(s.conn, there ? MATH_ROOT : '', () => readApi(store).docsTree(LIBRARY, MATH_ROOT));
  useDocsChanged(store, tree.reload);
  const list = useRef<HTMLDivElement>(null);
  useReadList(list);
  useFirstRow(list);
  if (topic === null && graphShown('math', query)) return <StudyGraph store={store} s={s} route={route} entry="math" query={query} place={dir} />;
  return <MathList store={store} s={s} route={route} query={query} there={there} tree={tree} list={list} />;
}

/** Math as its list: the folders, and the chapters with their search. */
function MathList({ store, s, route, query, there, tree, list }: ReadProps & { query: URLSearchParams; there: boolean; tree: Loaded<DocsTree>; list: RefObject<HTMLDivElement | null> }) {
  const dir = query.get('dir') ?? '', words = query.get('q') ?? '', topic = query.get('topic');
  const t = tree.value;
  const chapters = useMemo(() => (t ? chaptersOf(t) : []), [t]);
  const counts = useMemo(() => (t ? folderCounts(t) : new Map<string, number>()), [t]);
  const branches: Branch[] = (t?.dirs ?? []).map((d) => ({ key: d.path, parent: d.parent === MATH_ROOT ? '' : d.parent, name: d.path.split('/').at(-1)!, count: counts.get(d.path) ?? 0 }));
  const inDir = chapters.filter((f) => !dir || f.path.startsWith(dir + '/'));
  const needle = words.toLocaleLowerCase().trim();
  const shown = needle ? inDir.filter((f) => chapterName(f.path).toLocaleLowerCase().includes(needle)) : inDir;
  const keep = new URLSearchParams(query);
  keep.delete('topic'); keep.delete('view');
  return <section class="view read-view" aria-label="Math" data-entry="math">
    <ReadHead title="Math"><ViewSwitch store={store} kind="math" route={route} graph={false} /></ReadHead>
    <div class="scroll read-page" ref={list} tabIndex={-1}>
      {!there ? <ReadStatus>{s.projectsListed ? 'The hub lists no project `library`: its math chapters are not shown.' : 'Reading the projects…'}</ReadStatus>
        : tree.error && !t ? <ReadProblem>{tree.error}</ReadProblem>
        : !t ? <ReadStatus>Reading the math folders…</ReadStatus>
        : !t.exists ? <>{topic !== null && <Topic store={store} topic={topic} />}<ReadStatus>The library project has no math chapter yet: openspec/{MATH_ROOT}.</ReadStatus></>
        : <div class="read-layout">
          <ReadTree tree="math" root="All chapters" branches={branches} current={dir} total={chapters.length} link={(k) => mathHref(k, keep)} />
          <section class="read-main" aria-label="Math chapters">
            {tree.error && <ReadProblem>{tree.error}</ReadProblem>}
            {topic !== null && <Topic store={store} topic={topic} />}
            <div class="read-counts"><span>{dir ? `${shown.length} of ${chapters.length} chapters in ${dir.slice(MATH_ROOT.length + 1)}` : `${shown.length} of ${chapters.length} chapters`}</span>
              {t.truncated && <span>The folder holds more than the hub lists.</span>}</div>
            <div class="read-filters"><label class="read-search"><span>Search</span>
              <input class="input" type="search" value={words} aria-label="Search the chapters" onInput={(e) => searchTo(store, query, e.currentTarget.value)} /></label></div>
            {!shown.length ? <ReadStatus>{needle ? 'No chapter has these words in its name.' : 'No chapter is in this folder.'}</ReadStatus>
              : <table class="read-table read-math-table" aria-label="Chapters"><thead><tr><th scope="col">Name</th><th scope="col">Folder</th></tr></thead>
                <tbody>{shown.map((f) => {
                  const at = chapterDir(f.path);
                  return <tr key={f.path} tabIndex={-1} data-read-row={f.path}>
                    <td data-cell="Name"><a data-read-open="" href={docHref(f.path)}>{chapterName(f.path)}</a></td>
                    <td data-cell="Folder">{at === MATH_ROOT ? 'no folder' : at.slice(MATH_ROOT.length + 1)}</td>
                  </tr>;
                })}</tbody></table>}
          </section>
        </div>}
    </div>
  </section>;
}
