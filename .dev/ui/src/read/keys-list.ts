// The keys of the read views, as the page's list of keys (`?`) shows them while one of those views is open: the keys
// the lists take before the page's own (read/list.tsx, read/work-list.tsx, read/viewkeys.ts). No DOM: unit-tested
// (test/read/unit/entries.test.ts); read/entries.tsx draws them (`ReadKeys`).
import { parseRoute } from '../route.ts';
import type { EntryId } from './entries.tsx';

export interface KeySection { title: string; entries: readonly EntryId[]; rows: readonly { shown: string; what: string }[] }

export const READ_KEY_SECTIONS: readonly KeySection[] = [
  {
    title: 'Library, Math and Learn', entries: ['library', 'math', 'learn'],
    rows: [
      { shown: 'j / k or ↑ / ↓', what: 'Move through the papers of the Library, the chapters of Math and Learn' },
      { shown: 'Tab', what: 'Enter or leave the rows' },
      { shown: 'Enter', what: 'Open the focused paper, chapter or link' },
      { shown: '/', what: 'Focus the search' },
      { shown: 'Esc', what: 'Leave the search' },
      { shown: '← / →', what: 'Move among the row’s title, read and Code links, or fold a collection or a folder' },
      { shown: 'c', what: 'Open the core components of the focused paper' },
      { shown: 'h / n / p', what: 'In a chapter: show or hide, or go to the next or previous change since you last read it' },
      { shown: 'Alt+E', what: 'In Learn, on selected words of a chapter: ask about that passage' },
    ],
  },
  {
    title: 'Candidates and Console', entries: ['candidates', 'console'],
    rows: [
      { shown: 'j / k or ↑ / ↓', what: 'Move through candidates, tasks or preview rows' },
      { shown: 'Tab', what: 'Enter or leave the tasks, the preview rows or a run’s rows' },
      { shown: '[ / ] or Alt+↑ / Alt+↓', what: 'The previous or next Console task' },
      { shown: 'Enter', what: 'Open a paper, or fold or unfold a task' },
      { shown: 'Space / Shift+Space', what: 'Tick a row or a range' },
      { shown: 'x / u / i', what: 'Drop, restore or import the ticked candidates or the focused one' },
      { shown: '/', what: 'Focus the Candidates search' },
      { shown: 'Esc', what: 'Leave the search, clear the ticks or close a confirmation' },
      { shown: 'F2 / Shift+F2', what: 'Move forward or back through the focused row’s controls' },
    ],
  },
];

/** The sections of the read view an address shows; none for any other place. */
export function readKeySections(hash: string): readonly KeySection[] {
  const r = parseRoute(hash);
  return r.view === 'entry' ? READ_KEY_SECTIONS.filter((x) => x.entries.includes(r.entry)) : [];
}
