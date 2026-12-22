// Learn: the lessons of the library project (`openspec/learn` of its main checkout) as topics learnt level by level,
// parsed in the page (read/learn-outline.ts): a topic's aim (`goal.md`), its outline (`index.md`), every chapter's
// points, then each chapter's text. The topics stand on the left (read/common.tsx `ReadTree`), a topic's or a chapter's
// page on the right. What is shown is the merged file, read only; approving and commenting stay in the review of the
// item in its worktree.
//
// | Place | Shows |
// |---|---|
// | A topic | its head (its next level), the strip of its four levels with where each stands, what it rests on, then its aim drawn (folded once the outline is there), its outline drawn, and its chapters: each with its sentence and where it stands |
// | A chapter | its level and state, whether a second agent checked the change that waits, Write this chapter, how its points stand on their sources, the questions sent on it, then the chapter drawn: every source line small under its point with its links live |
// | All topics | the learn folder's `index.md`; with no topic, the words that say where one is named |
//
// Where a level stands, which button a topic or a chapter carries and why it is off are worked out in
// read/learn-levels.ts. A press sends the project's coordinator one line through the hub (read/learn-data.ts), shown
// as Asked for, or Being written once a worktree of the topic is there. The hub keeps no line: when no coordinator is
// reached, the page says so and nothing is asked. An approval starts nothing. Ask on a line is read/learn-ask.tsx.
//
// A chapter is drawn by the page's markdown viewer: pictures from inside the learn folder, links between lessons kept
// in the page, links to other merged docs of the project opened as those files. What changed in a chapter since master
// last read it in this browser is marked in place (`h` hides or shows it, `n` `p` step through it), and the reading
// place is kept when the chapter changes. Nothing here tests or places master: no quiz, no score, nothing due. The
// Learnt boxes are master's and live in the vault; the page shows and ticks none.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { NO_BASE } from '../changes.ts';
import { drawDiagrams } from '../diagram.ts';
import { keepPlace, markChanges, placeBlocks, stepChange } from '../diff.ts';
import { renderDoc } from '../markdown.ts';
import { drawMath } from '../math.ts';
import { sanitize } from '../sanitize.ts';
import type { Store } from '../store.ts';
import { plural } from '../text.ts';
import { pictureFailed } from '../ui/viewers/doc.tsx';
import { noCoordinator, problem } from './api.ts';
import { forgetAsked, markAsked, useAsked } from './asked.ts';
import { ReadHead, ReadProblem, ReadStatus, ReadTree, readApi, useDocsChanged, useLoad, type Branch } from './common.tsx';
import { lessonLine, notSentWords } from './coordinator.ts';
import { docHref, LIBRARY, libraryThere } from './data.ts';
import { useLibraryProject } from './follow.ts';
import type { ReadProps } from './entries.tsx';
import { StudyGraph } from './graph-study.tsx';
import { graphShown, ViewSwitch } from './graph.tsx';
import { ChapterAsk } from './learn-ask.tsx';
import { askedKey, chapterName, finishLinks, learnDoc, learnHref, learnPathOf, markSources, namePicturesOutside } from './learn-data.ts';
import {
  chapterStand, checkWords, levelAsks, nextLevel, NO_CHECK, NO_POINTS_YET, NO_TOPIC, restsOn, reviewHref, shownAsks, sourceWords, strip, topicCount, topicLevel,
  worktreeHref, type Control, type Lessons,
} from './learn-levels.ts';
import { buildOutline, LEARN_ROOT, learnEntries, outlineFiles, type LearnTopic, type LearnView as Outline, type Read } from './learn-outline.ts';
import { keepReading, lastReading } from './learn-readings.ts';
import { useFirstRow, useReadList } from './list.tsx';
import { readStyle } from './style.ts';
import type { DocsTree } from './types.ts';
import { useViewKeys } from './viewkeys.ts';

readStyle();

const NO_FOLDER = 'The library project has no lesson yet: openspec/learn. Name a topic in the coordinator\'s session to start one.';
const NO_LIBRARY = 'The hub lists no project `library`: its lessons are not shown.';

/** The outline of the learn folder: its tree, the texts of its index files and chapters (read again only when their
 *  size or time moved), read again when the project's merged docs may have changed. */
function useOutline(store: Store, conn: ReadProps['s']['conn'], there: boolean): { view?: Outline; tree?: DocsTree; error?: string; reload(): void } {
  const api = readApi(store);
  const texts = useRef(new Map<string, { stamp: string; read: Read }>());
  const tree = useLoad<{ tree: DocsTree; view: Outline }>(conn, there ? LEARN_ROOT : '', async () => {
    const t = await api.docsTree(LIBRARY, LEARN_ROOT), kept = texts.current, want = new Set(outlineFiles(t));
    await Promise.all(t.files.filter((f) => want.has(f.path)).map(async (f) => {
      const stamp = `${f.size}/${f.modified_at}`, had = kept.get(f.path);
      if (had?.stamp === stamp && 'text' in had.read) return;
      try { kept.set(f.path, { stamp, read: { text: (await api.docText(LIBRARY, f.path)).text } }); }
      catch (e) { kept.set(f.path, { stamp, read: { error: problem(e) } }); }
    }));
    for (const p of kept.keys()) if (!want.has(p)) kept.delete(p);
    return { tree: t, view: buildOutline(t, (p) => kept.get(p)?.read) };
  });
  useDocsChanged(store, tree.reload);
  return { ...(tree.value ? { view: tree.value.view, tree: tree.value.tree } : {}), ...(tree.error ? { error: tree.error } : {}), reload: tree.reload };
}

// ---- a level's control: its button, or its asking while that is open ----
/** The control of one asking (read/learn-levels.ts `Control`): the button, which sends the coordinator exactly that
 *  line, with why it is off beside it; or what the tab asked while it is open, as its pill with what it waits for,
 *  Ask again while no worktree of the topic is there, and the worktree once one is. `row`: in a chapter's row of a
 *  topic's page, where only a button that is on stands (the row's words say the rest). `linked`: the head it stands in
 *  has the link to that review already (a chapter's head, by the chapter's own item). */
function LevelControl({ store, c, row, linked }: { store: Store; c: Control; row?: boolean; linked?: boolean }) {
  const [busy, work] = useState(false), [error, fail] = useState(''), lock = useRef(false);
  const send = async () => {
    if (lock.current || !c.on) return;
    lock.current = true; work(true); fail('');
    try {
      await readApi(store).tell(LIBRARY, lessonLine(c.ask.topic, c.ask.level));
      markAsked(askedKey(c.ask.key), c.ask.title);
      store.notify('ok', `The coordinator was asked: ${c.ask.title}.`);
    } catch (e) { fail(notSentWords(noCoordinator(e), problem(e))); }
    finally { lock.current = false; work(false); }
  };
  if (c.kind === 'open') {
    if (row) return null;
    const taken = c.request.state === 'taken';
    return <span class="learn-request" data-request={c.request.state} data-key={c.ask.key}>
      <span class="pill" data-paper-state={taken ? 'reading' : 'asked'}>{c.words}</span>
      {taken ? <a class="btn btn-secondary btn-sm" data-link="worktree" href={worktreeHref(c.request.worktree)}>Open its worktree</a>
        : <button type="button" class="btn btn-secondary btn-sm" data-level={c.ask.key} data-again="" disabled={!c.on || busy} title={c.ask.title} onClick={() => void send()}>Ask again</button>}
      {c.notes.map((n) => <span key={n} class="cap muted learn-note" data-note="">{n}</span>)}
      {error && <span class="cap warn-text" role="alert" data-not-sent="">{error}</span>}
    </span>;
  }
  if (row && !c.on) return null;
  return <span class="learn-request" data-key={c.ask.key}>
    <button type="button" class="btn btn-secondary btn-sm" data-level={c.ask.key} disabled={!c.on || busy} title={c.why || c.ask.title} onClick={() => void send()}>{c.label}</button>
    {!row && c.why && <span class="cap muted learn-why" data-why="">{c.why}</span>}
    {!row && !linked && c.review && <a class="btn btn-secondary btn-sm" href={c.review}>Open its review</a>}
    {error && <span class="cap warn-text" role="alert" data-not-sent="">{error}</span>}
  </span>;
}

// ---- a text of the learn folder drawn ----
/** Draws `root` anew (`draw`) and keeps the block master was reading at the top of `scroller` where it stood: the first
 *  block in view is found again in the new drawing by its words (a block that changed keeps the scroll as it was). */
function holdPlace(scroller: HTMLElement, root: HTMLElement, draw: () => void): void {
  const top = scroller.getBoundingClientRect().top;
  const el = placeBlocks(root).find((x) => x.getClientRects().length && x.getBoundingClientRect().bottom > top + 4);
  const y = el?.getBoundingClientRect().top, words = el?.textContent, name = el?.nodeName;
  draw();
  if (!el || y === undefined) return;
  const again = placeBlocks(root).find((x) => x.nodeName === name && x.textContent === words);
  if (!again) return;
  const hold = () => { if (again.isConnected) scroller.scrollTop += again.getBoundingClientRect().top - y; };
  hold();
  requestAnimationFrame(hold);
}

interface Shown { path: string; text: string; before: string | null; first: boolean }

/** A doc of the learn folder (an aim, an index, a chapter), drawn, its source lines marked. `remember`: a chapter, whose
 *  readings are kept and compared. `onCount`: how many changes were marked; `onShown`: the hash of the bytes drawn. */
function LearnDoc({ store, s, path, files, all, query, remember, line, onCount }: {
  store: Store; s: ReadProps['s']; path: string; files: ReadonlySet<string>; all: ReadonlySet<string>; query: string; remember: boolean; line?: number;
  onCount?(n: number, first: boolean): void;
}) {
  const api = readApi(store), vault = LIBRARY;         // the readings of this browser are kept by project and path
  const doc = useLoad<{ text: string; hash: string }>(s.conn, path, () => api.docText(LIBRARY, path));
  useDocsChanged(store, doc.reload);
  const [saved, setSaved] = useState<{ path: string; text: string | null } | null>(null);
  const first = useRef<{ path: string; text: string } | null>(null);
  useEffect(() => {
    if (!remember) return;
    let live = true;
    void lastReading(vault, path).then((t) => { if (live) setSaved({ path, text: t }); });
    return () => { live = false; };
  }, [vault, path, remember]);
  const text = doc.value?.text;
  const shown: Shown | null = useMemo(() => {
    if (text === undefined || (remember && saved?.path !== path)) return null;
    if (first.current?.path !== path) first.current = { path, text };
    if (!remember) return { path, text, before: null, first: false };
    // against the reading kept in this browser; on a first reading, against the text first shown in this visit
    const kept = saved!.text, before = kept !== null ? kept : first.current.text !== text ? first.current.text : null;
    return { path, text, before, first: before === null };
  }, [text, path, saved, remember]);
  useEffect(() => { if (remember && text !== undefined && text.trim()) void keepReading(vault, path, text); }, [vault, path, text, remember]);
  const pictures = api.docUrl(LIBRARY, LEARN_ROOT + '/');
  const ctx = useMemo(() => learnDoc(path, files, query, (p) => api.docUrl(LIBRARY, p)), [path, [...files].join('\n'), query]);
  const out = useMemo(() => (shown ? sanitize(namePicturesOutside(renderDoc(shown.text, ctx).html), pictures) : ''), [shown?.text, ctx]);
  const was = useMemo(() => (shown?.before != null ? { html: sanitize(namePicturesOutside(renderDoc(shown.before, ctx).html), pictures) } : null), [shown?.before, ctx]);
  const body = useRef<HTMLDivElement>(null), drawnFor = useRef('');
  useLayoutEffect(() => {
    const root = body.current;
    if (!root || !shown) return;
    const scroller = root.closest<HTMLElement>('.scroll'), same = drawnFor.current === path;
    const draw = () => {
      root.innerHTML = out;
      const n = was ? markChanges(root, was.html) : NO_BASE;
      finishLinks(root, path, all);
      markSources(root);
      for (const img of root.querySelectorAll('img')) img.addEventListener('error', () => pictureFailed(img, pictures));
      onCount?.(n, shown.first);
      return n;
    };
    let stopMath: (() => void) | void, stopDiagrams: () => void;
    if (same && scroller) holdPlace(scroller, root, draw);                                  // the reading place, kept on an update
    else { draw(); if (scroller) scroller.scrollTop = 0; }
    drawnFor.current = path;
    stopMath = drawMath(root);
    stopDiagrams = drawDiagrams(root);
    if (!same && line) {
      const on = (el: HTMLElement) => { const m = /^(\d+)-(\d+)$/.exec(el.dataset.l ?? ''); return !!m && Number(m[1]) <= line && Number(m[2]) >= line; };
      const at = [...root.querySelectorAll<HTMLElement>('[data-l]')].filter(on).find((el) => ![...el.querySelectorAll<HTMLElement>('[data-l]')].some(on));   // the line's own block, not the list around it
      at?.scrollIntoView({ block: 'center' });
      at?.classList.add('is-flash');
    }
    return () => { stopDiagrams(); stopMath?.(); };
  }, [out, was]);
  return <>
    {doc.error && <ReadProblem>{doc.error}</ReadProblem>}
    {!shown && !doc.error && <ReadStatus>Reading {path.split('/').at(-1)}…</ReadStatus>}
    <article class="doc md learn-doc-body" hidden={!shown}><div class="doc-body" ref={body} data-learn-doc={path} /></article>
    {shown && !shown.text.trim() && <p class="doc-empty muted">This file is empty.</p>}
  </>;
}

/** A topic's strip: its four levels, each with where it stands; a step that waits in review links there. */
function Strip({ l, topic }: { l: Lessons; topic: LearnTopic }) {
  const steps = strip(l, topic);
  return <ol class="learn-strip" aria-label="Levels">{steps.map((st) => {
    const words = <><b>{st.n} {st.name}</b> <span class="learn-step-words">{st.words}</span></>;
    return <li key={st.n} data-step={st.name.toLowerCase()} data-state={st.state} title={st.title || undefined}>
      {st.href ? <a href={st.href}>{words}</a> : words}
    </li>;
  })}</ol>;
}

/** Learn: at its top or a topic the graph it shares with Math when that is what master chose, else its topics and chapters. */
export default function LearnView(props: ReadProps) {
  const query = useMemo(() => new URLSearchParams(props.route.query ?? ''), [props.route.query]), at = learnPathOf(props.route.rest);
  return !/\.md$/i.test(at) && graphShown('learn', query) ? <StudyGraph {...props} entry="learn" query={query} place={at === LEARN_ROOT ? '' : at} /> : <LearnList {...props} />;
}

function LearnList({ store, s, route }: ReadProps) {
  const query = useMemo(() => { const q = new URLSearchParams(route.query ?? ''); q.delete('view'); return q.toString(); }, [route.query]);
  const there = libraryThere(s.projects);
  const { view, tree, error } = useOutline(store, s.conn, there);
  const entries = useMemo(() => learnEntries(view), [view]);
  const topics = useMemo(() => { const m = new Map<string, LearnTopic>(); for (const [p, e] of entries) if (!e.chapter) m.set(p, e.topic); return m; }, [entries]);
  const docOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const [p, e] of entries) if (!e.chapter) { if (e.topic.index) m.set(e.topic.index, p); if (e.topic.goal) m.set(e.topic.goal, p); }
    return m;
  }, [entries]);
  const named = learnPathOf(route.rest), path = named === LEARN_ROOT || (view && named === view.index) ? '' : docOf.get(named) ?? named;
  const entry = path ? entries.get(path) : undefined, topic = entry?.topic, chapter = entry?.chapter;
  const files = useMemo(() => new Set((tree?.files ?? []).filter((f) => /\.md$/i.test(f.path)).map((f) => f.path)), [tree]);
  const all = useMemo(() => new Set(tree?.all ?? []), [tree]);
  useEffect(() => { if (there && !(LIBRARY in s.items)) store.want(`items:${LIBRARY}`); }, [there]);
  const lib = useLibraryProject(store), asked = useAsked();
  // what the library project holds is known: the projects, its items and its worktrees were read
  const known = s.projectsListed && (!there || (LIBRARY in s.items && !!lib.worktrees));
  const asks = useMemo(() => (lib.worktrees ? levelAsks(asked, lib.worktrees) : null), [JSON.stringify(asked), lib.worktrees]);
  const l: Lessons = { project: there ? LIBRARY : '', items: there ? s.items[LIBRARY] ?? null : null, asks, coordinator: lib.coordinator };
  // what the tab asked shows by itself (its doc is merged or waits in review), or its worktree came and went: it is forgotten
  const taken = useRef(new Set<string>());
  const done = useMemo(() => {
    if (!view || !asks) return '';
    const out = new Set(shownAsks(l, topics));
    for (const a of asks) { if (a.state === 'taken') taken.current.add(a.key); else if (taken.current.has(a.key)) { taken.current.delete(a.key); out.add(a.key); } }
    return [...out].join('\n');
  }, [view, asks, l.items]);
  useEffect(() => { if (done) forgetAsked(...done.split('\n').map(askedKey)); }, [done]);
  const [count, setCount] = useState<{ path: string; n: number; first: boolean } | null>(null);
  const main = useRef<HTMLDivElement>(null);
  useReadList(main);
  useFirstRow(main);
  const reading = !!chapter?.written;
  useViewKeys((p) => {
    if (p.alt || !reading || !['h', 'n', 'p'].includes(p.key) || document.activeElement?.closest('input, textarea, select')) return false;
    const root = main.current?.querySelector<HTMLElement>('[data-learn-doc]'), scroller = main.current;
    if (!root || !scroller) return false;
    const n = count?.path === path ? count.n : NO_BASE;
    if (n <= 0) { store.notify('ok', n === 0 ? 'Nothing changed since you last read this chapter.' : 'This is your first reading of this chapter here: nothing to compare.'); return true; }
    if (p.key === 'h') { keepPlace(scroller, placeBlocks(root), () => store.setDiff(!s.diff)); return true; }
    if (!s.diff) store.setDiff(true);
    const at = stepChange(root, p.key === 'n' ? 1 : -1);
    if (at) store.notify('ok', `Change ${at} of ${n}`);
    return true;
  });

  const branches: Branch[] = [];
  for (const [key, e] of entries) {
    const name = e.chapter ? chapterName(e.chapter) : e.topic.title;
    if (e.chapter) branches.push({ key, name, parent: e.topic.path, count: '', planned: !e.chapter.written, ...(e.chapter.written ? {} : { title: `${name} (no points yet)` }) });
    else {
      const bare = topicLevel(e.topic) === 'named';
      branches.push({ key, name, parent: e.parent?.path ?? '', count: topicCount(e.topic), planned: bare, ...(bare ? { title: `${name} (no aim yet)` } : {}) });
    }
  }
  const link = (to: string) => learnHref(to, query);
  const problems = view?.problems ?? [];
  const title = chapter ? chapterName(chapter) : topic ? topic.title : path ? path.split('/').at(-1)! : 'All topics';
  // what is drawn under the head: a chapter; for a chapter with no file its line of the outline; at the top the library's index
  const docPath = !view ? '' : !path ? view.index : reading ? path : chapter ? topic!.index : '';
  // the file a place shows, opened as the merged file by the page's own viewer
  const merged = !view ? '' : topic && !chapter ? (topic.outline ? topic.index : topic.goal) : docPath;
  const counted = count?.path === docPath ? count : null;
  const stand = view && topic && chapter ? chapterStand(l, topic, chapter) : null;
  const item = stand?.doc.item;
  const next = view && topic && !chapter ? nextLevel(l, topic) : null;
  const rests = view && topic && !chapter ? restsOn(l, topic, topics) : [];
  const check = chapter && known && item ? checkWords(item) : '', sources = reading && chapter ? sourceWords(chapter) : null;
  const drawn = (p: string, remember: boolean, line?: number) => <LearnDoc key={`${p}#${line ?? ''}`} store={store} s={s} path={p} files={files} all={all} query={query} remember={remember}
    {...(line ? { line } : {})} {...(remember ? { onCount: (n: number, first: boolean) => setCount({ path: p, n, first }) } : {})} />;
  const chapters = topic && !chapter && topic.outline && <section class="learn-outline" aria-label="Chapters">
    <h3>Chapters · {topic.chapters.length}</h3>
    {topic.chapters.length ? <ul>{topic.chapters.map((c) => {
      const st = chapterStand(l, topic, c);
      return <li key={c.path} data-read-row={c.path} tabIndex={-1} data-planned={c.written ? undefined : ''} data-level={c.level}>
        <a data-read-open="" href={link(c.path)}>{chapterName(c)}</a>
        <span class="cap muted" data-caption="">{known ? st.caption : ''}</span>
        {known && st.write && <LevelControl store={store} c={st.write} row />}
        {c.statement && <span class="learn-statement">{c.statement}</span>}
      </li>;
    })}</ul> : <p class="cap muted">No chapter yet.</p>}
  </section>;
  return <section class="view read-view" aria-label="Learn" data-entry="learn">
    <ReadHead title="Learn"><ViewSwitch store={store} kind="learn" route={route} graph={false} /></ReadHead>
    {!there ? <div class="scroll read-page"><ReadStatus>{s.projectsListed ? NO_LIBRARY : 'Reading the projects…'}</ReadStatus></div>
      : error && !view ? <div class="scroll read-page"><ReadProblem>{error}</ReadProblem></div>
      : !view ? <div class="scroll read-page"><ReadStatus>Reading the learn folder…</ReadStatus></div>
      : !view.there ? <div class="scroll read-page"><ReadStatus>{NO_FOLDER}</ReadStatus></div>
      : <div class="learn-layout">
        <ReadTree tree="learn" root="All topics" branches={branches} current={path} total={view.topics.length} link={link}
          before={problems.length > 0 && <details class="learn-problems"><summary>{plural(problems.length, 'problem')} in {LEARN_ROOT}</summary>
            <ul>{problems.map((p, i) => <li key={i}><a href={docOf.has(p.file) ? link(docOf.get(p.file)!) : all.has(p.file) ? docHref(p.file) : undefined}>{p.file}{p.line ? `, line ${p.line}` : ''}</a>: {p.words.slice(p.words.indexOf(': ') + 2)}</li>)}</ul>
          </details>} />
        <section class="learn-main" aria-label={title}>
          <div class="learn-head">
            <h2 title={title}>{title}</h2>
            {stand && known && <span class="pill learn-stand" data-stand={stand.doc.state} data-level={chapter!.level}>{stand.head}</span>}
            {check && <span class={check === NO_CHECK ? 'pill learn-check' : 'cap muted learn-check'} data-check={check === NO_CHECK ? 'none' : 'checked'}
              title={check === NO_CHECK ? 'No second agent read the change that waits against its sources.' : `${item!.check!.by} read this version against its sources and held no point.`}>{check}</span>}
            {stand?.write && known && <LevelControl store={store} c={stand.write} linked={!!item} />}
            {next?.control && known && <LevelControl store={store} c={next.control} />}
            {reading && counted && <span class="diff-note" data-changes={counted.n}>{counted.n > 0 ? `${plural(counted.n, 'change')} since you last read it` : counted.first ? 'First reading' : counted.n === 0 ? 'No change since you last read it' : ''}</span>}
            {item && <a class="btn btn-secondary btn-sm" data-link="review" href={reviewHref(LIBRARY, item.item)}>Open its review</a>}
            {merged && <a class="btn btn-secondary btn-sm" data-link="merged" href={docHref(merged)}>Open the file</a>}
          </div>
          {topic && !chapter && <div class="learn-sub" data-sub="topic">
            {known ? <Strip l={l} topic={topic} /> : <ol class="learn-strip" aria-busy="true" />}
            {next?.words && <p class="cap muted learn-next-words" data-next="">{next.words}</p>}
            {rests.length > 0 && <div class="learn-rests" data-rests="">
              <b class="cap">Rests on:</b>{' '}{rests.map((r, i) => <span key={r.name} class="learn-rest" data-rest={r.topic ? 'lesson' : 'none'}>
                {i > 0 && <span aria-hidden="true"> · </span>}
                {r.topic ? <a href={link(r.topic)}>{r.name}</a> : r.name} <span class="cap muted">({r.words})</span>
                {r.next && known && <>{' '}<LevelControl store={store} c={r.next} /></>}
              </span>)}
            </div>}
          </div>}
          {chapter && <div class="learn-sub" data-sub="chapter">
            {!reading && <p class="cap muted" data-no-points="">{NO_POINTS_YET} <a href={link(topic!.path)}>{topic!.title}</a></p>}
            {sources?.words && <span class="cap muted" data-sources="">{sources.words}</span>}
            {sources?.warn && <span class="cap warn-text" role="note" data-sources-warn="">{sources.warn}</span>}
            {reading && known && <ChapterAsk store={store} there={there} path={path} item={item} coordinator={lib.coordinator}
              body={() => main.current?.querySelector<HTMLElement>('[data-learn-doc]') ?? null} after={() => main.current?.focus({ preventScroll: true })} />}
          </div>}
          <div class={`scroll read-page learn-doc`} ref={main} tabIndex={-1} data-diff={s.diff ? 'on' : 'off'}>
            {error && <ReadProblem>{error}</ReadProblem>}
            {path && !entry ? <p class="learn-empty">This Learn entry is no longer there.</p>
              : topic && !chapter ? <>
                {topic.goal && <details class="learn-level-doc" data-level="aim" open={!topic.outline}><summary>Aim</summary>{drawn(topic.goal, false)}</details>}
                {topic.outline && <section class="learn-level-doc" data-level="outline" aria-label="Outline">{drawn(topic.index, false)}</section>}
                {!topic.goal && !topic.outline && <p class="learn-empty">This topic has no aim yet.</p>}
              </>
              : docPath ? drawn(docPath, reading, chapter && !reading && chapter.line ? chapter.line : undefined)
              : chapter ? <p class="learn-empty">This chapter has no points yet.</p>
              : view.topics.length ? <p class="learn-empty">{`${LEARN_ROOT} has no index.md: the topics stand on the left.`}</p> : null}
            {!path && !view.topics.length && <p class="learn-empty" data-no-topic="">{NO_TOPIC}</p>}
            {chapters}
          </div>
        </section>
      </div>}
  </section>;
}
