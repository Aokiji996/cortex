// What keeps a focused candidate in sight under what sticks to the top of Candidates: the bar of the ticked rows
// ("6 ticked", Drop, Restore, Import into…, Clear) and the head of the row's run. The run heads stick below the bar,
// whose height is measured; a row that takes the focus under them is scrolled just below them. The bar folds its
// buttons into a menu ("…") when they do not fit beside its words.
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { compositionKey } from '../keys.ts';
import { focusHandoff } from './focus.ts';

type Viewport = { heads: Set<HTMLElement>; bar?: HTMLElement; barHeight: number; frame?: number };
const viewports = new WeakMap<HTMLElement, Viewport>();

function viewport(list: HTMLElement) {
  let view = viewports.get(list);
  if (!view) viewports.set(list, view = { heads: new Set(), barHeight: 0 });
  return view;
}

function revealAfterLayout(list: HTMLElement) {
  const view = viewport(list);
  if (view.frame !== undefined) return;
  view.frame = requestAnimationFrame(() => {
    view.frame = undefined;
    const row = document.activeElement?.closest<HTMLElement>('[data-candidate]');
    if (row && list.contains(row)) revealCandidate(row, true);
  });
}

/** Watches a run's head: it sticks below the bar, and a change of its height brings the focused row of its run back in sight. */
export function watchRunHead(head: HTMLElement) {
  const list = head.closest<HTMLElement>('.read-candidates')!;
  const view = viewport(list);
  view.heads.add(head);
  if (view.barHeight) head.style.insetBlockStart = `${view.barHeight}px`;
  let height = -1;
  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return;
    const measured = entry.borderBoxSize[0]?.blockSize ?? head.offsetHeight;
    if (measured === height) return;
    height = measured;
    if (head.parentElement?.contains(document.activeElement)) revealAfterLayout(list);
  });
  observer.observe(head, { box: 'border-box' });
  return () => { observer.disconnect(); view.heads.delete(head); };
}

/** Scrolls the list so that `row` stands just below the bar and its run's head, when they cover it or it is out of
 *  sight. `onlyCovered`: a row out of sight is left where it is. */
export function revealCandidate(row: HTMLElement, onlyCovered = false) {
  const list = row.closest<HTMLElement>('.read-candidates');
  const header = row.closest('.work-run')?.firstElementChild;
  if (!list || !header) return;
  const frame = list.getBoundingClientRect(), item = row.getBoundingClientRect();
  if (onlyCovered && (item.bottom <= frame.top || item.top >= frame.bottom)) return;
  const head = header.getBoundingClientRect(), bar = viewport(list).bar?.getBoundingClientRect();
  const covered = Math.max(frame.top, head.bottom, bar?.bottom ?? frame.top);
  if (item.top + .5 >= covered && item.top < frame.bottom) return;
  const previousTop = list.scrollTop;
  const top = Math.max(0, Math.floor(previousTop + item.top - frame.top - (bar?.height ?? 0) - head.height));
  if (top === previousTop) return;
  list.scrollTop = top;
  if (!onlyCovered) revealAfterLayout(list);
}

/** The bar of the ticked rows: how many, and the actions on them (`children`). */
export function CandidateSelection({ count, children }: { count: number; children: ComponentChildren }) {
  const bar = useRef<HTMLDivElement>(null), label = useRef<HTMLElement>(null), actions = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [compact, setCompact] = useState(false), [open, show] = useState(false);
  useLayoutEffect(() => {
    const box = bar.current, words = label.current, buttons = actions.current;
    const list = box?.closest<HTMLElement>('.read-candidates');
    if (!box || !words || !buttons || !list) return;
    const view = viewport(list);
    view.bar = box;
    const adjustMenu = () => {
      const style = getComputedStyle(box), gap = parseFloat(style.columnGap);
      const available = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const actionGap = parseFloat(getComputedStyle(buttons).columnGap);
      const widths = [...buttons.children].reduce((sum, button) => sum + button.getBoundingClientRect().width, 0);
      setCompact(words.getBoundingClientRect().width + gap + widths + Math.max(0, buttons.children.length - 1) * actionGap > available);
    };
    const setHeight = (height: number) => {
      if (view.barHeight === height) return;
      view.barHeight = height;
      // the heads' own offsets: nothing the rows inherit changes
      for (const head of view.heads) head.style.insetBlockStart = height ? `${height}px` : '';
      revealAfterLayout(list);
    };
    const observer = new ResizeObserver((entries) => {
      const resized = entries.find((entry) => entry.target === box);
      const height = resized && (resized.borderBoxSize[0]?.blockSize ?? box.offsetHeight);
      adjustMenu();
      if (height !== undefined) setHeight(height);
    });
    observer.observe(box, { box: 'border-box' });
    observer.observe(words);
    for (const button of buttons.children) observer.observe(button);
    return () => {
      observer.disconnect();
      view.bar = undefined;
      setHeight(0);
    };
  }, []);
  const close = () => {
    const handoff = focusHandoff(actions.current, () => opener.current);
    show(false);
    requestAnimationFrame(() => handoff());
  };
  return <div ref={bar} class="work-selection" role="group" aria-label="Ticked candidates" data-menu={compact ? '' : undefined} data-menu-open={compact && open ? '' : undefined}
    onFocusOut={(e) => { if (open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) show(false); }}
    onKeyDown={(e) => {
      if (compact && open && e.key === 'Escape' && !compositionKey(e)) { e.preventDefault(); e.stopPropagation(); close(); }
    }}>
    <strong ref={label}>{count} ticked</strong>
    <button ref={opener} class="btn btn-secondary btn-sm work-selection-menu" type="button" aria-label="Candidate actions"
      aria-expanded={compact && open} aria-controls="candidate-actions" onClick={() => show(!open)}>…</button>
    <div ref={actions} class="work-selection-actions" id="candidate-actions">{children}</div>
  </div>;
}
