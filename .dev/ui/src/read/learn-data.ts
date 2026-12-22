// Learn's addresses, what it asks the coordinator for (a topic's next level: its aim, its outline, every chapter's
// points; a chapter's text), and what a doc of the learn folder needs to be drawn in the page: its links between
// lessons kept in the page, its links to other merged docs of the project opened as those files, its pictures from
// inside the learn folder only, its source lines marked. No DOM, so unit-tested (test/read/unit/learn.test.ts), save
// `finishLinks` and `markSources`, which work on the drawn doc.
import { isPicture, resolvePath, type DocContext } from '../markdown.ts';
import { docHref, restPath } from './data.ts';
import { LEARN_ROOT, type LearnChapter, type LearnTopic } from './learn-outline.ts';

const enc = encodeURIComponent;

/** Learn's address for a place of the learn folder (a topic, a chapter, an index), with the rest of the address. */
export const learnHref = (path = '', query = ''): string =>
  `#/read/learn${path ? `/${path.split('/').map(enc).join('/')}` : ''}${query ? `?${query}` : ''}`;

/** The place of the learn folder an address names after `learn/`; '' for Learn's top, and for anything that does not
 *  read or lies outside the learn folder. */
export function learnPathOf(rest: string | undefined): string {
  const p = restPath(rest);
  return p && (p === LEARN_ROOT || p.startsWith(LEARN_ROOT + '/')) ? p : '';
}

// ---- what Learn asks the coordinator for ----
// An asking's key is the path, from the learn folder, of what master asks for, as the read harness's texts name them:
// `<topic>/goal.md` a topic's aim, `<topic>/index.md` its outline, `<topic>/index.md#points` the points of every
// chapter of the outline that has none yet, a chapter's path that chapter's text. The tab remembers an asking by its
// key (read/asked.ts, `lesson:<key>`). Its title is what master sees; `topic` and `level` are the two parts of the line
// the coordinator gets ("Read page · lesson <topic>: <level>").
/** A path of the learn folder from the learn folder itself (a key's path, a topic as the line names it). */
export const fromLearn = (path: string): string => (path.startsWith(LEARN_ROOT + '/') ? path.slice(LEARN_ROOT.length + 1) : path);

export interface LearnRequest { key: string; title: string; topic: string; level: string }

/** The key the tab remembers an asking by. */
export const askedKey = (key: string): string => `lesson:${key}`;

/** A chapter as its page's head and the tree name it: "02 · Bands". */
export const chapterName = (c: Pick<LearnChapter, 'n' | 'title'>, sep = ' · '): string => `${String(c.n).padStart(2, '0')}${sep}${c.title}`;

/** The aim of a topic: `<topic>/goal.md`, titled "Aim of <topic>". */
export const aimRequest = (t: Pick<LearnTopic, 'path' | 'title'>): LearnRequest =>
  ({ key: `${fromLearn(t.path)}/goal.md`, title: `Aim of ${t.title}`, topic: fromLearn(t.path), level: `the aim (${t.title})` });

/** The outline of a topic: `<topic>/index.md`, titled "Outline of <topic>". */
export const outlineRequest = (t: Pick<LearnTopic, 'path' | 'title'>): LearnRequest =>
  ({ key: `${fromLearn(t.path)}/index.md`, title: `Outline of ${t.title}`, topic: fromLearn(t.path), level: 'the outline' });

/** The points of every chapter of a topic's outline that has none yet (`chapters` of them): `<topic>/index.md#points`,
 *  titled "Points of 5 chapters of <topic>". */
export const pointsRequest = (t: Pick<LearnTopic, 'path' | 'title'>, chapters: number): LearnRequest =>
  ({ key: `${fromLearn(t.path)}/index.md#points`, title: `Points of ${chapters} ${chapters === 1 ? 'chapter' : 'chapters'} of ${t.title}`,
    topic: fromLearn(t.path), level: 'the points of every chapter that has none yet' });

/** A chapter's text (Write this chapter): the chapter's path from the learn folder, titled "Text of 02 · Bands (<topic>)". */
export const chapterRequest = (c: Pick<LearnChapter, 'path' | 'n' | 'title'>, t: Pick<LearnTopic, 'path' | 'title'>): LearnRequest =>
  ({ key: fromLearn(c.path), title: `Text of ${chapterName(c)} (${t.title})`, topic: fromLearn(t.path), level: `the text of the chapter ${c.path.split('/').at(-1)!}` });

/** The folder a topic named in words gets: lower case, with hyphens ("Fourier series" is `fourier-series`); '' for a name
 *  that holds no letter or digit. */
export const topicFolder = (name: string): string =>
  name.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');

/** The marker a picture outside the learn folder gets as its address, so it is named in its place. */
const OUTSIDE = 'outside-learn:';
const inLearn = (path: string | null): path is string => !!path && path.startsWith(LEARN_ROOT + '/') && path.split('/').every((p) => p && !p.startsWith('.'));

/** How a chapter (at `path`, from the `openspec` folder) is drawn: a link to another markdown file of the learn folder
 *  (`files`) opens it in Learn; a picture inside the learn folder is the hub's `doc` of the merged docs (`docUrl`). */
export function learnDoc(path: string, files: ReadonlySet<string>, query: string, docUrl: (p: string) => string): DocContext {
  return {
    path, files,
    routeTo: (to) => learnHref(to, query),
    assetUrl: (written) => {
      const to = resolvePath(path, written);
      return inLearn(to) && isPicture(to) ? docUrl(to) : OUTSIDE + written;
    },
  };
}

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');

/** The drawn markup of a chapter with every picture outside the learn folder named in its place (before the markup is
 *  cleaned, which would drop it unseen). */
export function namePicturesOutside(html: string): string {
  return html.replace(new RegExp(`<img src="${OUTSIDE}([^"]*)" alt="([^"]*)"[^>]*>`, 'g'), (_m, src: string, alt: string) => {
    const written = unesc(src);
    return `<span class="img-off" data-nodiff="" title="${escHtml(`Outside ${LEARN_ROOT}: ${written}`)}">image not loaded: ${alt || escHtml(written)} (outside ${LEARN_ROOT})</span>`;
  });
}

/** In a drawn doc of the learn folder: a relative link Learn does not show itself (a math chapter, a paper's read) that
 *  names a file of the project's merged docs (`all`: their paths) opens that file, read only. A link to a file that
 *  is not there stays as the page drew it, words with its address in the title. */
export function finishLinks(root: HTMLElement, path: string, all: ReadonlySet<string>): void {
  for (const el of root.querySelectorAll<HTMLElement>('a.dead')) {
    const title = el.getAttribute('title') ?? '', written = title.startsWith('Not an item in review: ') ? title.slice('Not an item in review: '.length) : '';
    if (!written || /^[a-z][a-z0-9+.-]*:/i.test(written)) continue;
    const to = resolvePath(path, written);
    if (!to || !all.has(to)) continue;
    const a = document.createElement('a');
    a.href = docHref(to);
    a.className = 'in';
    a.title = `Opens the merged file: openspec/${to}`;
    a.append(...el.childNodes);
    el.replaceWith(a);
  }
}

/** Whether a paragraph's words are a source line: it starts `From: `. */
export const isSourceLine = (words: string): boolean => /^From: /.test(words.trimStart());

/** In a drawn doc of a lesson: every paragraph that starts `From: ` (the source of a point, of a paragraph or of an
 *  answer) is marked `learn-source`, so it is drawn small and muted under what it holds for; answers how many. */
export function markSources(root: HTMLElement): number {
  let n = 0;
  for (const p of root.querySelectorAll<HTMLElement>('p')) {
    if (!isSourceLine(p.textContent ?? '')) continue;
    p.classList.add('learn-source');
    n++;
  }
  return n;
}
