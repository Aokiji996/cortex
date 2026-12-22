// The page's own notice of a question that came to wait while master looks elsewhere (71): "New
// question in vggt_any / add-head · Show · Dismiss". Show opens the question. At most three stand,
// then "and 2 more". What waited when the page first read the inbox and a question master is
// looking at make none; a notice leaves when its question is answered.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { State, Store } from '../store.ts';
import { Icon } from './icons.tsx';
import { Words } from './parts.tsx';

interface Need { key: string; id: number; words: string }

export function NeedNotices({ s, store }: { s: State; store: Store }) {
  const seen = useRef<Set<string> | null>(null);
  const [stack, keep] = useState<Need[]>([]);
  const route = s.route;
  useLayoutEffect(() => {
    if (!s.listed) return;
    const now: Need[] = [];
    for (const e of s.inbox) if (e.type === 'question') {
      const q = e.question;
      now.push({ key: `q${q.id}`, id: q.id, words: `New question in ${q.project}${q.worktree ? ` / ${q.worktree}` : ''}` });
    }
    const present = new Set(now.map((n) => n.key));
    if (!seen.current) { seen.current = present; return; }      // what waited at the first read is no news
    const add = now.filter((n) => !seen.current!.has(n.key) && !(route.view === 'question' && route.id === n.id));
    for (const n of now) seen.current.add(n.key);
    keep((old) => (add.length || old.some((n) => !present.has(n.key)) ? [...old.filter((n) => present.has(n.key)), ...add] : old));
  }, [s.inbox, s.listed]);

  if (!stack.length) return null;
  return <div class="need-notices" aria-label="New questions">
    {stack.slice(0, 3).map((n) => <div class="need-notice" key={n.key} data-need={n.key}>
      <span role="status"><Words text={n.words} /></span>
      <button type="button" class="toast-act" onClick={() => { keep((old) => old.filter((x) => x.key !== n.key)); store.go({ view: 'question', id: n.id }); }}>Show</button>
      <button type="button" class="icon-btn" aria-label="Dismiss" title="Dismiss" onClick={() => keep((old) => old.filter((x) => x.key !== n.key))}><Icon n="x" /></button>
    </div>)}
    {stack.length > 3 && <div class="need-notice" role="status">and {stack.length - 3} more</div>}
  </div>;
}
