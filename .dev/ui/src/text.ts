// Small words the views share: counts, moments, sizes, the first words of a text, a drawn doc's name;
// and the direction controls in an agent's words, each drawn as a small named mark (`[RLO]`) that
// turns no text, so `\u202edevorppa ton` can never read as "not approved".
export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** How long ago a moment of the hub was, in words; empty for no moment. */
export function ago(time: string, now: number = Date.now()): string {
  const t = Date.parse(time);
  if (!time || Number.isNaN(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return plural(Math.floor(s / 86400), 'day') + ' ago';
}

/** A moment as a time of day, with its day when that is not today; empty for no moment. */
export function clock(time: string, now: number = Date.now()): string {
  const t = new Date(time);
  if (!time || Number.isNaN(t.getTime())) return '';
  const two = (n: number) => String(n).padStart(2, '0'), at = `${two(t.getHours())}:${two(t.getMinutes())}`, today = new Date(now);
  return t.toDateString() === today.toDateString() ? at : `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())} ${at}`;
}

export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} kB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A name cut at its joints, where a long one may wrap: after `-`, `_` and `/`, and before `.`, but not before a file's
 *  ending (`.md`, `.tex`: up to five characters after the last dot), which stays with the part before it. The parts,
 *  joined, are the name. */
export function joints(name: string): string[] {
  const parts = name.split(/(?<=[-_/])|(?=\.)/).filter(Boolean), last = parts.length - 1;
  if (last > 0 && /^\.[^.]{1,5}$/.test(parts[last]!) && !/[-_/]$/.test(parts[last - 1]!)) parts.splice(last - 1, 2, parts[last - 1]! + parts[last]!);
  return parts;
}

/** The first words of a text, on one line. */
export function firstWords(text: string, most = 60): string {
  const flat = text.trim().replace(/\s+/g, ' ');
  if (flat.length <= most) return flat;
  const cut = flat.slice(0, most + 1), at = cut.lastIndexOf(' ');
  return (at > most / 2 ? cut.slice(0, at) : flat.slice(0, most)) + '…';
}

/** A markdown item the page draws (its name ends in .md or .markdown); another ending is shown as it is. */
export const isMd = (item: string): boolean => /\.(md|markdown)$/i.test(item);

// ---- direction controls: drawn as marks, never obeyed ----
const TURNS: Record<string, [string, string]> = {
  '\u202a': ['LRE', 'left-to-right embedding'], '\u202b': ['RLE', 'right-to-left embedding'], '\u202c': ['PDF', 'pop directional formatting'],
  '\u202d': ['LRO', 'left-to-right override'], '\u202e': ['RLO', 'right-to-left override'],
  '\u2066': ['LRI', 'left-to-right isolate'], '\u2067': ['RLI', 'right-to-left isolate'], '\u2068': ['FSI', 'first strong isolate'], '\u2069': ['PDI', 'pop directional isolate'],
  '\u200e': ['LRM', 'left-to-right mark'], '\u200f': ['RLM', 'right-to-left mark'], '\u061c': ['ALM', 'Arabic letter mark'],
};
/** Every direction control: the embeddings, overrides and isolates, and the bare marks. */
export const TURN = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/g;
const MARKS = '\u200e\u200f\u061c';
/** The short names a mark may carry (sanitize.ts lets no other through). */
export const TURN_NAMES: readonly string[] = Object.values(TURNS).map(([short]) => short);

export interface Turn { char: string; short: string; name: string }

/** A direction control as master is told it: its short name, and its name with its code point. */
export function turnOf(char: string): Turn {
  const [short, name] = TURNS[char] ?? ['?', 'direction control'];
  return { char, short, name: `${name} (U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}): drawn as a mark, it ${MARKS.includes(char) ? 'reorders' : 'turns'} no text here` };
}

/** Words cut into plain text and the direction controls in them. */
export function turns(words: string): (string | Turn)[] {
  const out: (string | Turn)[] = [];
  let from = 0;
  for (const m of words.matchAll(TURN)) {
    if (m.index! > from) out.push(words.slice(from, m.index));
    out.push(turnOf(m[0]));
    from = m.index! + 1;
  }
  if (from < words.length || !out.length) out.push(words.slice(from));
  return out;
}

/** Words for a place that holds text only (a tooltip, a notification): each direction control as its short name in brackets. */
export const turnsNamed = (words: string): string => words.replace(TURN, (c) => `[${turnOf(c).short}]`);

const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** The markup of one direction control's mark: the control itself, isolated, with its short name drawn before it. */
export const turnMarkup = (t: Turn): string => `<span class="bidi" data-bidi="${t.short}" title="${escAttr(t.name)}">${t.char}</span>`;

/** Markup with every direction control in its text drawn as its mark, before the browser lays any of it out. In a tag
 *  (an attribute's value) a control is named in brackets instead. A formula's source (`span.math`) is left to math.ts,
 *  which shows such a formula as written and names each control. Plain: no DOM. */
export function markTurnsHtml(html: string): string {
  TURN.lastIndex = 0;
  if (!TURN.test(html)) return html;
  let inMath = 0;
  return html.split(/(<[^>]*>)/).map((part) => {
    if (part.startsWith('<')) {
      if (/^<span\b[^>]*\bclass="math\b/.test(part)) inMath++;
      else if (inMath && part.startsWith('</span')) inMath--;
      else if (inMath && /^<span\b/.test(part)) inMath++;
      return part.replace(TURN, (c) => `[${turnOf(c).short}]`);
    }
    return inMath ? part : part.replace(TURN, (c) => turnMarkup(turnOf(c)));
  }).join('');
}

/** The mark of one direction control, as an element of the page (browser only). */
export function turnMark(t: Turn, doc: Document = document): HTMLElement {
  const el = doc.createElement('span');
  el.className = 'bidi';
  el.dataset.bidi = t.short;
  el.title = t.name;
  el.textContent = t.char;
  return el;
}

/** Every direction control in the text under `root` drawn as its mark (browser only). A drawn formula is left to math.ts;
 *  so is any element `skip` names. */
export function isolateTurns(root: Node, skip = '.bidi, .katex, .math'): void {
  const doc = root.ownerDocument ?? (root as Document);
  const walk = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT), found: Text[] = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n as Text;
    TURN.lastIndex = 0;
    if (!TURN.test(t.data) || t.parentElement?.closest(skip)) continue;
    found.push(t);
  }
  TURN.lastIndex = 0;
  for (const t of found) t.replaceWith(...turns(t.data).map((p) => (typeof p === 'string' ? p : turnMark(p, doc))));
}
