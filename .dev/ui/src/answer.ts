// An agent's question and master's answer to it: the options chosen, master's own words, or
// both. Everything the page says about an answer comes from here, so the line "Your answer: ..."
// and what the hub is sent cannot differ.
import type { Question } from './types.ts';
import { firstWords } from './text.ts';

/** An answer as master composes it. */
export interface Given { options: string[]; text: string }

/** How a question takes its options. */
export interface Asks { several: boolean; least: number; most: number }

export function asks(q: Pick<Question, 'choose' | 'least' | 'most'>): Asks {
  const several = q.choose === 'several';
  return { several, least: several ? q.least || 0 : 0, most: several ? q.most || 0 : 0 };
}

/** The line under a question: how many of its options to choose. */
export function howMany(q: Question): string {
  const a = asks(q);
  if (!a.several) return 'Choose one';
  if (a.least && a.most) return a.least === a.most ? `Choose ${a.least}` : `Choose ${a.least} to ${a.most}`;
  if (a.least) return `Choose at least ${a.least}`;
  return a.most ? `Choose up to ${a.most}` : 'Choose any that apply';
}

/** The options after one was clicked: a question that takes one moves the choice (or takes it off), one that takes
 *  several puts it on or off by itself. Always in the question's own order. */
export function toggled(q: Question, picked: string[], key: string): string[] {
  if (!q.options.some((o) => o.key === key)) return picked;
  const on = picked.includes(key);
  if (!asks(q).several) return on ? [] : [key];
  return q.options.map((o) => o.key).filter((k) => (k === key ? !on : picked.includes(k)));
}

const list = (keys: string[]): string => (keys.length < 2 ? keys.join('') : `${keys.slice(0, -1).join(', ')} and ${keys[keys.length - 1]}`);
const labelOf = (q: Question, key: string): string => q.options.find((o) => o.key === key)?.label ?? '';
const named = (q: Question, key: string): string => (labelOf(q, key) ? `${key} — ${labelOf(q, key)}` : key);

/** What will be sent, or was, in words: one choice with its label, several by their letters, the note, or master's
 *  own words. `full`: the note in full (once it is settled); else its first words. '' when there is nothing yet. */
export function answerLine(q: Question, p: Given, full: boolean): string {
  const text = p.text.trim(), words = full ? text : firstWords(text);
  if (!p.options.length) return text ? `Your answer, in your own words: ${words}` : '';
  const chosen = p.options.length === 1 ? named(q, p.options[0]!) : list(p.options);
  return `Your answer: ${chosen}${text ? `, with your note: ${words}` : ''}`;
}

/** The answer in words that stand without the question beside them. */
export function chosenWords(q: Question, p: Given): string {
  return [...p.options.map((k) => named(q, k)), ...(p.text.trim() ? [firstWords(p.text)] : [])].join(' · ');
}

/** Why this cannot be given as the answer yet; '' when it can. Master's own words alone always stand. */
export function unready(q: Question, p: Given): string {
  const a = asks(q), n = p.options.length, text = p.text.trim();
  if (!n && !text) return q.options.length ? 'Choose an option or type your answer.' : 'Type your answer.';
  if (n && a.least && n < a.least) return `Choose at least ${a.least}: ${n} ${n === 1 ? 'is' : 'are'} chosen. Or choose none and answer in your own words.`;
  if (n && a.most && n > a.most) return `Choose at most ${a.most}: ${n} ${n === 1 ? 'is' : 'are'} chosen.`;
  return '';
}

/** What the hub is sent: the chosen options and the words, both named. */
export function answerBody(p: Given): { options: string[]; text: string } {
  return { options: p.options, text: p.text.trim() };
}

/** What the field is: a note that goes with the choice, or the whole answer when nothing is chosen. */
export function noteHint(q: Question, picked: string[]): string {
  if (picked.length) return `Add a note to ${list(picked)}`;
  return q.options.length ? 'Or answer in your own words' : 'Answer in your own words';
}

/** A kept answer read defensively against the question: only its own option keys, in its own order. */
export function keptAnswer(q: Question, v: unknown): Given | null {
  const k = v as Partial<Given> | null;
  if (!k || typeof k !== 'object' || typeof k.text !== 'string' || !Array.isArray(k.options)) return null;
  const keys = new Set(k.options.filter((o): o is string => typeof o === 'string'));
  return { options: q.options.map((o) => o.key).filter((x) => keys.has(x)), text: k.text };
}
