// Master's priority of a project (3): a whole number in a box, higher standing higher in the side
// menu, on Projects, in the inbox and in a Send of every project. Enter or leaving the box saves it
// (`Store.setProjectPriority`); Escape puts it back; what is not a whole number, or what the hub
// refuses, puts the box back to the priority it has.
import { useLayoutEffect, useState } from 'preact/hooks';
import { compositionKey } from '../keys.ts';
import type { State, Store } from '../store.ts';

/** A priority as master typed it: a whole number (spaces around it allowed), else null. */
export function readPriority(text: string): number | null {
  if (!/^\s*[-+]?\d+\s*$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : null;
}

export function Priority({ project, s, store }: { project: string; s: State; store: Store }) {
  const prio = s.projects.find((p) => p.id === project)?.priority ?? 0;
  const key = `prio:${project}`, busy = !!s.busy[key], refused = s.refused[key];
  const [text, setText] = useState(String(prio));
  useLayoutEffect(() => setText(String(prio)), [project, prio]);
  const save = (v: string) => {
    const n = readPriority(v);
    if (n === null) { setText(String(prio)); return; }
    setText(String(n));
    if (n === prio) return;
    void store.setProjectPriority(project, n).then((ok) => { if (!ok) setText(String(prio)); });
  };
  return <span class="prio-wrap" data-prio="project">
    <label class="prio" title="The project's priority: a whole number, the larger the higher, 0 until you set it. Enter or leaving the box saves it; Esc puts it back.">
      <span class="cap muted">Priority</span>
      <input class="input prio-in mono" type="text" inputMode="numeric" autocomplete="off" spellcheck={false} value={text} readOnly={busy}
        aria-label={`Priority of ${project}`}
        onInput={(e) => setText(e.currentTarget.value)} onBlur={(e) => save(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (compositionKey(e)) return;
          const box = e.currentTarget;
          if (e.key === 'Enter') { e.preventDefault(); box.blur(); }
          else if (e.key === 'Escape') { e.preventDefault(); box.value = String(prio); setText(String(prio)); box.blur(); }
          e.stopPropagation();
        }} />
    </label>
    {refused && <span class="refused prio-refused" role="alert">{refused}</span>}
  </span>;
}
