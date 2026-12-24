// The chip `problem N`: how many questions of a project wait for master's answer (src/problems.ts),
// one soft pill in the warning colour, the same wherever it stands, a link to the first of them
// (the question's own view). It stands where master reads the project: on its row of the side menu
// after its name; on the row of each worktree a question was asked from; and at the end of the
// crumb, before the head's other pills, in a review, a file read only, a worktree's page, a folder's
// pictures and the project's page. With no question open nothing is drawn. Short of room in a row
// it is the same pill with the question mark and its number; in a head the crumb wraps and it
// keeps its words, but in a medium window's, which is one line; its title says it in a sentence.
//
// The link's box always asks for the room of the words (styles/problems.css) and the row may shrink
// it; the pill drawn in it is the words while the box has their room, else the short form.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { problemLabel, problemsOf, problemWords } from '../problems.ts';
import type { State } from '../store.ts';
import type { Question } from '../types.ts';
import { Icon } from './icons.tsx';
import { href } from './parts.tsx';

/** `list`: the problems, the first the one to answer first. `worktree`: the worktree whose row it stands on. */
export function ProblemChip({ project, list, worktree = '' }: { project: string; list: readonly Question[]; worktree?: string }) {
  const box = useRef<HTMLAnchorElement>(null), n = list.length;
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {                               // the words while the box has their room
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const look = () => setShort(el.scrollWidth > el.clientWidth);
    look();
    const seen = new ResizeObserver(look);
    seen.observe(el);
    return () => seen.disconnect();
  }, [n]);
  const first = list[0];
  if (!first) return null;
  const words = problemWords(n, project, worktree), label = problemLabel(n);
  return <a ref={box} class="problem" data-problems={n} data-project={project} data-worktree={worktree || undefined} data-label={label} data-short={short ? '' : undefined}
    href={href({ view: 'question', id: first.id })} title={words} aria-label={words} style={n > 9 ? `--pb-d:${String(n).length}` : undefined}>
    <span class="pb-pill">{short ? <><Icon n="question" />{n}</> : label}</span></a>;
}

/** The chip of a project as the inbox holds its questions: at the end of a head's crumb. */
export function ProjectProblems({ project, s }: { project: string; s: Pick<State, 'inbox'> }) {
  return <ProblemChip project={project} list={problemsOf(s.inbox, project)} />;
}
