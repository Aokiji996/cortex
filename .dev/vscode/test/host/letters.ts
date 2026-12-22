// The letters, typed where master writes. The keys of the review are plain letters: a, r, j, k, h,
// s, and the same letters with Alt. A letter is also what master types, so the one thing that must
// never happen is that a letter typed into something master is writing decides on a file. These
// cases of the real key test (test/host/cold.ts) press the keys on the display with the keyboard in
// each such place: the command list, the review view, a comment box, the terminal, Find.
//
// In each, a file of the review that waits is in front; the six keys with Alt and then the six
// letters are pressed; the review must have decided nothing and moved nothing (by the hub's list,
// by what the window asked of the hub, and by what the window shows); and the letters are read
// back from the place, so that no case passes because the keys went nowhere. (Where a key with Alt is
// free VS Code opens a menu on it, Run on Alt+R and Help on Alt+H, and the letters after it would go
// to the menu. That is VS Code's and not the review's: the menus' letters are off in these cases'
// profile, so the keyboard stays where the case put it.)
//
// Ported from the older Hub Review 0.13.8 (test/host/letters.ts), which ran inside the window; here the
// package is the installed one and the window is asked through the probe.
import fs from 'node:fs';
import path from 'node:path';
import type { Case, Setup } from './cold.ts';

const LETTERS = ['a', 'r', 'j', 'k', 'h', 's'];
const WITH_ALT = LETTERS.map((l) => `alt+${l}`);
const WORD = LETTERS.join('');
const FILE = 'writing/context.ts';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Everything a key of the review could change: what the hub holds, what it was asked, what the window shows and said. */
async function held(s: Setup): Promise<string> {
  const seen = await s.see();
  return JSON.stringify({
    hub: [...(await s.items())].map(([rel, i]) => `${rel} ${i.state} ${i.held ? 'held' : ''}`).sort(),
    asked: s.proxy.asked.filter((a) => a.method !== 'GET').map((a) => `${a.method} ${a.path}`),
    front: seen.front,
    tab: seen.tab,
    diff: seen.diff,
    waiting: seen.waiting,
    unsent: seen.unsent,
    told: seen.told,
    said: seen.said,
  });
}

/**
 * One place: the file in front with the keyboard in its page, then the keyboard in the place
 * (`place`), the keys with Alt, the letters; nothing of the review changed; `arrived` then shows
 * that the letters were pressed there, and answers what is wrong if they were not.
 */
async function nothingFrom(s: Setup, place: () => Promise<string | undefined>, arrived: () => Promise<string | undefined>): Promise<string | undefined> {
  const wrong = (await s.open(3)) ?? (await s.bring(FILE));
  if (wrong) return wrong;
  if ((await s.items()).get(FILE)?.state !== 'needs_review') return `${FILE} does not wait for review`;
  const misplaced = await place();
  if (misplaced) return misplaced;
  const before = await held(s);
  await s.press(...WITH_ALT);
  await sleep(1500);
  const afterAlt = await held(s);
  if (afterAlt !== before) return `the keys with Alt did something of the review's: ${afterAlt} (before: ${before})`;
  await s.press(...LETTERS);
  await sleep(1500);
  const after = await held(s);
  if (after !== before) return `the letters did something of the review's: ${after} (before: ${before})`;
  return arrived();
}

const letterCase = (where: string, place: (s: Setup) => Promise<string | undefined>, arrived: (s: Setup) => Promise<string | undefined>, settings: Record<string, unknown> = {}): Case => ({
  name: `the letters typed in ${where}: nothing is decided or moved, and the letters are read back there`,
  // (the letters as a word in the file: a search finds it when they are typed into its box)
  files: { [FILE]: `export const text = "${WORD}";\n` },
  settings: { 'window.enableMenuBarMnemonics': false, ...settings },
  run: (s) => nothingFrom(s, () => place(s), () => arrived(s)),
});

export const LETTER_CASES: Case[] = [
  letterCase(
    'the command list',
    async (s) => {
      await s.ask({ run: [['workbench.action.showCommands']], wait: 600 });
      const where = await s.where();
      return where === 'the command list' ? undefined : `the keyboard is not in the command list: it is in ${where}`;
    },
    async (s) => {
      const holds = await s.copied();
      await s.press('Escape');
      return holds === `>${WORD}` ? undefined : `the command list holds ${JSON.stringify(holds)}, not ">${WORD}"`;
    },
  ),
  letterCase(
    'the review view',
    async (s) => {
      // (the keyboard on another row than the file in front: were a letter a key of the review, it would act on the file in front)
      const seen = await s.ask({ reveal: 'src/d.ts', wait: 600 });
      if (!seen || seen.error) return `the view did not take the keyboard: ${seen?.error ?? 'the probe did not answer'}`;
      const where = await s.where();
      return where === 'the review view' ? undefined : `the keyboard is not in the review view: it is in ${where}`;
    },
    async (s) => {
      // (a list keeps no letters: that they went to it is shown by the keyboard still being there)
      const where = await s.where();
      return where === 'the review view' ? undefined : `after the letters the keyboard is no longer in the review view: it is in ${where}`;
    },
  ),
  letterCase(
    'a comment box',
    async (s) => {
      const seen = await s.ask({ select: [1, 1], box: true, wait: 400 });
      if (!seen || seen.error) return `no comment box opened: ${seen?.error ?? 'the probe did not answer'}`;
      const where = await s.where();
      return where === 'a comment box' ? undefined : `the keyboard is not in the comment box: it is in ${where}`;
    },
    async (s) => {
      const seen = await s.see();
      return seen.drafts.includes(WORD) ? undefined : `the comment box holds ${JSON.stringify(seen.drafts)}, not "${WORD}"`;
    },
  ),
  letterCase(
    'the terminal, in a folder master trusts',
    async (s) => {
      // (a program that writes what it is sent into a file: what the terminal got is read there)
      const got = path.join(s.profile, 'letters.txt');
      await s.ask({ terminal: got, wait: 3000 });
      for (let i = 0; i < 100 && !fs.existsSync(got); i++) await sleep(100);
      return fs.existsSync(got) ? undefined : 'the program in the terminal did not start';
    },
    async (s) => {
      const got = path.join(s.profile, 'letters.txt');
      // (what the program was sent with Alt comes before the letters: an escape and the letter, each time)
      await s.press('Return', 'ctrl+d');
      for (let i = 0; i < 100 && !(fs.existsSync(got) && fs.readFileSync(got, 'utf8').endsWith(`${WORD}\n`)); i++) await sleep(100);
      const text = fs.existsSync(got) ? fs.readFileSync(got, 'utf8') : undefined;
      if (!text?.endsWith(`${WORD}\n`)) return `the program in the terminal got ${text === undefined ? 'nothing' : JSON.stringify(text)}, not the letters`;
      await s.ask({ closeTerminals: true });
      return undefined;
    },
    // (In a folder master trusts: VS Code gives a folder that is not trusted no terminal, and asks to trust it first.)
    { 'security.workspace.trust.enabled': false },
  ),
  letterCase(
    'Find, the search box of the file',
    async (s) => {
      await s.ask({ run: [['actions.find']], wait: 600 });
      const where = await s.where();
      return where === 'Find' ? undefined : `the keyboard is not in the search box: it is in ${where}`;
    },
    async (s) => {
      const holds = await s.copied();
      await s.press('Escape');
      return holds === WORD ? undefined : `the search box holds ${JSON.stringify(holds)}, not "${WORD}"`;
    },
  ),
];
