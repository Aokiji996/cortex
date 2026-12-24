// The rail of an expanded window (840 to 1,199 px, src/layout.ts): the page's places at the left edge, each an icon with
// its name under it, the one shown marked. The menu's button stands on top of it, in the top bar's line, and slides the
// whole side menu over the page, the rail with it. A place inside a project (its worktrees, its files) marks Projects,
// a question the inbox it is asked in.
import { ENTRIES } from '../read/entries.tsx';
import type { Route } from '../route.ts';
import type { State } from '../store.ts';
import { plural } from '../text.ts';
import { Icon, type IconName } from './icons.tsx';
import { href } from './parts.tsx';

interface Place { id: string; label: string; icon: IconName; to: Route }

const PLACES: readonly Place[] = [
  { id: 'inbox', label: 'Inbox', icon: 'inbox', to: { view: 'inbox' } },
  { id: 'vault', label: 'Vault', icon: 'book', to: { view: 'vault' } },
  { id: 'progress', label: 'Progress', icon: 'list', to: { view: 'progress' } },
  ...ENTRIES.map((e): Place => ({ id: e.id, label: e.label, icon: e.icon, to: { view: 'entry', entry: e.id } })),
  { id: 'projects', label: 'Projects', icon: 'folder', to: { view: 'projects' } },
];

/** The entry of the rail a place of the page belongs to. */
export function railPlace(r: Route): string {
  switch (r.view) {
    case 'entry': return r.entry;
    case 'inbox': case 'question': return 'inbox';
    case 'vault': case 'progress': return r.view;
    default: return 'projects';
  }
}

/** `rows`: how many things wait in the inbox. `covered`: a drawer lies over the rail, so no key reaches it. */
export function Rail({ s, rows, covered }: { s: State; rows: number; covered: boolean }) {
  const at = railPlace(s.route);
  return <nav class="rail" aria-label="Main places" inert={covered}>
    {PLACES.map((p) => <a key={p.id} class="rail-entry" data-entry={p.id} href={href(p.to)} aria-current={p.id === at ? 'true' : undefined}>
      <span class="rail-sign"><Icon n={p.icon} />{p.id === 'inbox' && rows > 0 && <span class="need rail-need" aria-hidden="true">{rows}</span>}</span>
      <span class="rail-name">{p.label}</span>
      {p.id === 'inbox' && rows > 0 && <span class="vh">{plural(rows, 'thing')} {rows === 1 ? 'waits' : 'wait'} for you</span>}
    </a>)}
  </nav>;
}
