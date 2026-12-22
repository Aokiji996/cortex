// Master's away switch and Notify's state, in words (8, 143). While the switch is on the hub
// tells master by its one channel (QQ) what needs master; off, nothing is sent. The page shows the
// switch, whether the channel is ready (a missing setting by its name, never a value), what the last
// message came to, and every message that did not leave or may not have arrived, with the hub's
// own reason. It composes no message and sends none: a failed message is tried again by the hub
// itself, and one that may have arrived, or that QQ holds for review, is never sent again.
//
// `readNotify` reads the hub's answer (`GET /v1/notify`) defensively: a part that is missing or of
// another shape reads as nothing said, never as trouble. Nothing here reads the network or draws.
import { clock, plural } from './text.ts';

/** What the last message came to. `result`: `sent`, `failed`, `unsure` or `held`, as the hub says it. */
export interface NotifyLast { at: string; result: string }
/** A message that did not leave (`failed`) or may not have arrived (`unsure`): its project, what it carried (`kinds`),
 *  when (`at`), how often it was tried, why (the hub's words, cleaned of keys), when the hub tries again (`again`,
 *  when it says), and whether QQ holds it for review (`held`). */
export interface NotifyMessage { project: string; kinds: string[]; at: string; tries: number; reason: string; again: string; held: boolean }
/** Notify's state: the switch and since when, the channel, whether it is ready, the name of the setting that is missing,
 *  any other reason it is not ready (`why`), the last result (null: nothing sent since the hub started; undefined:
 *  the hub does not say), and the messages that failed or may not have arrived. */
export interface Notify {
  away: boolean; since: string; channel: string; ready: boolean; missing: string; why: string;
  last: NotifyLast | null | undefined; failed: NotifyMessage[]; unsure: NotifyMessage[];
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function readMessage(v: unknown): NotifyMessage | null {
  const m = obj(v);
  if (!m) return null;
  const kinds = Array.isArray(m.kinds) ? m.kinds.filter((k): k is string => typeof k === 'string') : typeof m.kind === 'string' ? [m.kind] : [];
  const state = text(m.state);
  return {
    project: text(m.project), kinds, at: text(m.at) || text(m.since), tries: typeof m.tries === 'number' && m.tries >= 0 ? Math.floor(m.tries) : 0,
    reason: text(m.reason), again: text(m.again), held: m.held === true || state === 'held',
  };
}

/** The hub's answer as the page reads it: `{away, since, channel, ready, missing, state, last: {at, result} | null,
 *  failed: [{project, kinds, at, tries, reason, again}], unsure: [{project, kinds, at, held, reason}]}`. `missing` may come
 *  as one name or several; a `channel` given as an object is read by its `name`; `state` (the channel in one line, as
 *  health says it) is why it is not ready when no setting is named. */
export function readNotify(raw: unknown): Notify {
  const n = obj(raw) ?? {}, ch = obj(n.channel);
  const list = (v: unknown) => (Array.isArray(v) ? v.map(readMessage).filter((m): m is NotifyMessage => !!m) : []);
  const missing = Array.isArray(n.missing) ? n.missing.filter((x) => typeof x === 'string').join(', ') : text(n.missing) || text(ch?.missing);
  const lastRaw = 'last' in n ? n.last : ch && 'last' in ch ? ch.last : undefined, l = obj(lastRaw);
  const last: Notify['last'] = l ? { at: text(l.at), result: text(l.result) } : typeof lastRaw === 'string' && lastRaw ? { at: '', result: lastRaw } : lastRaw === undefined ? undefined : null;
  const ready = typeof n.ready === 'boolean' ? n.ready : typeof ch?.ready === 'boolean' ? ch.ready : !missing;
  return {
    away: n.away === true || obj(n.away)?.away === true, since: text(n.since) || text(obj(n.away)?.since),
    channel: text(n.channel) || text(ch?.name), ready, missing, why: text(n.why) || text(n.problem) || text(ch?.problem) || (ready ? '' : text(n.state)),
    last, failed: list(n.failed), unsure: list(n.unsure),
  };
}

/** A channel's name as master reads it. */
export function channelName(name: string): string {
  return ({ qq: 'QQ' } as Record<string, string>)[name] ?? (name || 'its channel');
}

/** The kinds Notify tells: one of each, and several. */
const KIND: Record<string, [one: string, many: string]> = {
  question: ['a question', 'questions'],
  review: ['an item to review', 'items to review'],
  not_picked_up: ['what you sent that its holder has not read', 'things you sent that their holders have not read'],
};

/** What a message carries, in words: "a question and an item to review", "2 questions and an item to review". A kind the
 *  page does not know keeps the hub's word. */
export function kindWords(kinds: readonly string[]): string {
  const count = new Map<string, number>();
  for (const k of kinds) count.set(k, (count.get(k) ?? 0) + 1);
  const w = [...count].map(([k, n]) => { const names = KIND[k]; return !names ? (n > 1 ? `${n} ${k}` : k) : n > 1 ? `${n} ${names[1]}` : names[0]; });
  return w.length < 2 ? w[0] ?? 'nothing named' : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`;
}

export type AwayTone = 'off' | 'on' | 'warn';
export interface AwayLine { tone: AwayTone; words: string }

/** Whether every message that may not have arrived is one QQ holds for review. */
const allHeld = (list: readonly NotifyMessage[]): boolean => list.length > 0 && list.every((m) => m.held);

/** What stands beside the switch. Off: "off". On, in a few words whether master is really told, the worst first: the
 *  channel not ready, messages that did not leave, messages that may not have arrived (or that QQ holds), what the last
 *  message came to; else "telling you by QQ". */
export function awayLine(n: Notify): AwayLine {
  if (!n.away) return { tone: 'off', words: 'off' };
  const by = channelName(n.channel);
  if (!n.ready) return { tone: 'warn', words: 'nothing can be sent' };
  if (n.failed.length) return { tone: 'warn', words: `${plural(n.failed.length, 'message')} not sent` };
  if (n.unsure.length) return { tone: 'warn', words: allHeld(n.unsure) ? `${plural(n.unsure.length, 'message')} held by ${by}` : `${plural(n.unsure.length, 'message')} may not have arrived` };
  if (n.last?.result === 'failed') return { tone: 'warn', words: 'last message failed' };
  if (n.last?.result === 'unsure') return { tone: 'warn', words: 'last message may not have arrived' };
  if (n.last?.result === 'held') return { tone: 'warn', words: `last message held by ${by}` };
  return { tone: 'on', words: `telling you by ${by}` };
}

/** The sentence under the switch in its panel. */
export function awaySays(n: Notify, now: number = Date.now()): string {
  const by = channelName(n.channel), since = clock(n.since, now), at = since ? ` since ${since}` : '';
  if (!n.away) return `Off${at}: nothing is sent. This page shows what needs you.`;
  if (!n.ready) return `On${at}: the hub would tell you by ${by} what needs you, but ${by} is not ready, so nothing is sent.`;
  return `On${at}: the hub tells you by ${by} what needs you: a question within seconds, the rest after a minute.`;
}

/** The channel's line in the panel: the setting that is missing, by its name (never a value), while it is not ready;
 *  else that it is set up, and what the last message came to with its moment. `bad`: it is said as a problem. */
export function channelSays(n: Notify, now: number = Date.now()): { bad: boolean; words: string } {
  const by = channelName(n.channel);
  if (!n.ready) {
    const why = n.missing ? `${n.missing} is missing` : n.why.replace(/^not ready:\s*/i, '').replace(/\.$/, '') || 'the hub does not say why';
    return { bad: true, words: `Not ready: ${why}. ${n.away ? 'Nothing can be sent until that is set.' : 'Nothing could be sent with Away on.'}` };
  }
  if (n.last === undefined) return { bad: false, words: 'Ready to send.' };
  if (n.last === null) return { bad: false, words: 'Set up. No message was sent yet since the hub started.' };
  const at = clock(n.last.at, now), when = at ? ` at ${at}` : '';
  if (n.last.result === 'failed') return { bad: true, words: `Set up. The last message failed${when}.` };
  if (n.last.result === 'unsure') return { bad: true, words: `Set up. The last message${at ? `, at ${at},` : ''} may not have arrived.` };
  if (n.last.result === 'held') return { bad: true, words: `Set up. The last message${at ? `, at ${at},` : ''} is held by ${by} for review.` };
  return { bad: false, words: `Set up. The last message reached ${by}${when}.` };
}

/** One message that did not leave or may not have arrived, as a row of the panel. */
export interface MessageRow { key: string; project: string; what: string; tried: string; next: string; reason: string; state: 'failed' | 'unsure' | 'held' }

/** `unsure`: it may have arrived (true) or did not leave (false). `on`: the away switch. A failed message is tried again
 *  by the hub itself, later and later, with no press of master's; one that may have arrived, or that QQ holds for
 *  review, is never sent again, so that master is never told twice. */
export function messageRow(m: NotifyMessage, unsure: boolean, on: boolean, now: number = Date.now(), channel = 'qq'): MessageRow {
  const at = clock(m.at, now), again = clock(m.again, now), by = channelName(channel);
  const state: MessageRow['state'] = !unsure ? 'failed' : m.held ? 'held' : 'unsure';
  const tried = state === 'held' ? `Held by ${by} for review${at ? ` since ${at}` : ''}: it may arrive once the review passes.`
    : state === 'unsure' ? `The send broke off before ${by} answered${at ? `, at ${at}` : ''}: it may or may not have arrived.`
    : `Tried ${m.tries > 0 ? plural(m.tries, 'time') : 'and failed'}${at ? `, last at ${at}` : ''}.`;
  const next = state === 'failed' ? (on ? `The hub tries again by itself${again ? `, at ${again}` : ''}.` : 'Nothing is tried while Away is off.')
    : 'It is never sent again, so that you are never told twice.';
  return { key: `${state}:${m.project}:${m.kinds.join()}:${m.at}`, project: m.project, what: kindWords(m.kinds), tried, next, reason: m.reason, state };
}
