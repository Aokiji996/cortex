/**
 * The check of a progress page: everything that would leave a hole in it, in plain words with
 * its line, before it is reviewed or exported.
 *
 * Three parts: the component library's reading rules on the page's text, the files the page
 * names, and the captions: every figure of a page (a component, a diagram, a picture that
 * stands alone in its paragraph) has a caption, since master comments on a figure by its
 * caption. A page names a media file as `media/<file>`, a file of its project's media folder
 * (`media/<project>/` of the progress project, outside git); a picture or a link may also name a
 * file beside the page. A component's file is always a media file: the hub draws a component
 * only from there.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, posix, resolve, sep } from 'node:path';
import { checkTalkSource, figureCaptions, hidesWhatFollows, isWebAddress, parseTalk, talkReferences, type FigureCaption } from '@present/components/reading';

/** One problem of a page. */
export interface Problem {
  /** The page, as given. */
  file: string;
  /** 1-based line in the page. */
  line: number;
  message: string;
  /** Whether it leaves a hole in the page (a missing file, hidden text): such a problem stops an export. */
  stops: boolean;
}

/** Where a page's files are. */
export interface PagePlace {
  /** The project the page reports on, for the messages. */
  project: string;
  /** The folder `media/<file>` is read from: the project's media folder. */
  media: string;
}

/** A talk's rule that is none of a page's: a page needs no frontmatter, its first heading titles it. */
const NO_TITLE = /^the talk has no title/;

/**
 * Returns where the files of a progress page are, by the page's own path.
 *
 * @param file - The page: `<checkout>/openspec/progress/<project>/<name>.md`.
 * @returns The project and `<checkout>/media/<project>`.
 * @throws Error naming the file when it is not at such a path.
 */
export function placeOfPage(file: string): PagePlace {
  const parts = resolve(file).split(sep);
  const n = parts.length;
  if (n < 5 || parts[n - 4] !== 'openspec' || parts[n - 3] !== 'progress' || !parts[n - 1].endsWith('.md')) {
    throw new Error(`${file} is not a progress page: a page is openspec/progress/<project>/<name>.md`);
  }
  const project = parts[n - 2];
  return { project, media: join(parts.slice(0, n - 4).join(sep) || sep, 'media', project) };
}

/**
 * Checks one page.
 *
 * @param file - The page's file.
 * @param place - Its project and media folder.
 * @returns Every problem, in line order. Never throws for a problem of the page: a page that
 *   cannot be read is one problem.
 */
export function checkPage(file: string, place: PagePlace): Problem[] {
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch (error) {
    return [{ file, line: 1, message: `the page could not be read: ${(error as Error).message}`, stops: true }];
  }
  const problems: Problem[] = checkTalkSource(source, file)
    .filter((w) => !NO_TITLE.test(w.message))
    .map((w) => ({
      file,
      line: w.line,
      message: w.message.replace(/^the talk could not be read/, 'the page could not be read'),
      stops: hidesWhatFollows(w) || /^the talk could not be read/.test(w.message),
    }));
  let refs: ReturnType<typeof talkReferences>;
  let figures: FigureCaption[];
  try {
    const talk = parseTalk(source, file);
    refs = talkReferences(talk);
    figures = figureCaptions(talk);
  } catch {
    // Said above, as the reading rules' one problem.
    return problems;
  }
  const here = dirname(file);
  const mediaName = `media/${place.project}/`;
  for (const ref of refs.files) {
    const add = (message: string) => problems.push({ file, line: ref.line, message, stops: true });
    // Read from the page's folder, a path written from `/` too.
    const path = posix.normalize(ref.path.replace(/^\/+/, ''));
    if (path === '..' || path.startsWith('../')) {
      add(`"${ref.path}" leaves the page's folder: a page shows the files of ${mediaName}, named media/<file>, and files beside it`);
    } else if (path.startsWith('media/')) {
      const rest = path.slice('media/'.length);
      const at = join(place.media, rest);
      if (!existsSync(at)) add(`media file "${ref.path}" is not found: ${mediaName}${rest} does not exist`);
      else if (!statSync(at).isFile() && ref.call !== undefined) add(`"${ref.path}" is a folder, not a file`);
    } else if (ref.call !== undefined) {
      add(`"${ref.path}" is not a media file: a component's file is a file of ${mediaName}, named media/<file>`);
    } else if (!existsSync(join(here, path))) {
      add(`file "${ref.path}" does not exist`);
    }
  }
  for (const call of refs.calls) {
    for (const [name, value] of Object.entries(call.attributes)) {
      if ((name === 'src' || name === 'view') && isWebAddress(value)) {
        problems.push({
          file,
          line: call.line,
          message: `${call.name} names a web address (${value}): the hub loads no file from the web; put the file in ${mediaName} and name it media/<file>`,
          stops: true,
        });
      }
    }
  }
  for (const figure of figures) {
    if (figure.caption === '') problems.push({ file, line: figure.line, message: noCaption(figure.kind), stops: true });
  }
  return problems.sort((a, b) => a.line - b.line);
}

/** What is said of a figure without a caption: what it is, why it needs one, and where it is written. */
function noCaption(kind: string): string {
  const why = 'master comments on a figure by its caption, one sentence that says what it shows';
  if (kind === 'picture') return `the picture has no caption: ${why}; write it in the brackets, ![<caption>](<file>)`;
  if (kind === 'diagram') return `the diagram has no caption: ${why}; write it after the language, \`\`\`mermaid caption="<caption>"`;
  return `${kind} has no caption: ${why}; write caption="<caption>" in the call`;
}

/** One problem as a line: `<file name>:<line>: <message>`. */
export function problemLine(problem: Problem): string {
  return `${basename(problem.file)}:${problem.line}: ${problem.message}`;
}
