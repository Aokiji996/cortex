// A doc is an agent's text. It is turned into the page's own markup here, by rules that give that
// text no way to run anything or to load anything from outside the hub:
//   - the parser's `html` is off; the forms of mark and br used in Obsidian notes have their own rules;
//   - a link leads to another item of the project in review, or opens a web address in a new tab,
//     or opens a PDF's page or an item in Zotero (the one other scheme a read writes), or is no link;
//   - a picture is loaded only when it is a picture file inside the `openspec` folder, from the hub's
//     `asset` request; anything else is named in its place.
// A direction control in the text is drawn as a named mark that turns nothing (text.ts).
// String in, string out: no DOM, so the rules are unit-tested. The page sanitizes the result once
// more before it is shown (sanitize.ts).
import MarkdownIt from 'markdown-it';
import { markTurnsHtml } from './text.ts';

export interface DocContext {
  /** The doc's path inside the `openspec` folder (the item). */
  path: string;
  /** The project's docs items in review: a link to one leads to its review. */
  files: ReadonlySet<string>;
  /** The hub's address of a picture the doc links to, from the link as the doc writes it. */
  assetUrl(written: string): string;
  /** The page's address of another item's review. */
  routeTo(path: string): string;
  /** Set for a progress page (`progress/<project>/<page>.md`), and only for one: its component calls are drawn in
   *  place (present.ts), and a file it names under `media/` is one of the project's media. */
  present?: Present;
}

/** What a progress page's components are drawn with. */
export interface Present {
  /** The hub's address of a media file, by its path as the page writes it after `media/`. */
  mediaUrl(rel: string): string;
  /** What every such address starts with. */
  mediaBase: string;
}

/** The project a progress page belongs to, by the page's path inside the `openspec` folder: `progress/<project>/<page>.md`;
 *  null for any other document. */
export function progressProject(path: string): string | null {
  return /^progress\/([^/]+)\/[^/]+\.md$/i.exec(path)?.[1] ?? null;
}

/** The media file a progress page names, as its path after `media/`; null when the written path names none: a web
 *  address, a path that does not start with `media/` once read from the page, or one that leaves the folder. */
export function mediaPath(written: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(written) || written.startsWith('//') || /[\0\\]/.test(written)) return null;
  let rel: string;
  try { rel = decodeURIComponent(written.replace(/[?#].*$/, '')); } catch { return null; }
  const out: string[] = [];
  for (const part of rel.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') { if (!out.length) return null; out.pop(); } else out.push(part);
  }
  return out.length > 1 && out[0] === 'media' && !out.some((x) => x.startsWith('.')) ? out.slice(1).join('/') : null;
}

export interface Rendered { html: string; properties: [string, string][] }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ctxOf = (env: unknown): DocContext => (env as { ctx: DocContext }).ctx;

const ext = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1), dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

/** A picture the hub's `asset` request serves, by its path. */
export const isPicture = (path: string): boolean => ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext(path));

/** Where a relative link written in the doc at `from` leads, inside the `openspec` folder; null when it leads anywhere else. */
export function resolvePath(from: string, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('/') || href.startsWith('\\')) return null;
  let rel: string;
  try { rel = decodeURIComponent(href.replace(/[?#].*$/, '')); } catch { return null; }
  if (!rel || /[\0\\]/.test(rel) || rel.startsWith('/')) return null;
  const out = from.split('/').slice(0, -1);
  for (const part of rel.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') { if (!out.length) return null; out.pop(); } else out.push(part);
  }
  return out.length ? out.join('/') : null;
}

const dead = (what: string) => `<a class="dead" title="Not an item in review: ${esc(what)}">`;

/** A link into Zotero, the one address out of the browser a paper's note holds (rule paper-note): a page of a PDF,
 *  `zotero://open-pdf/library/items/<attachment>?page=<n>` (with `&annotation=<key>` for a highlight), or an item,
 *  `zotero://select/library/items/<key>`. Matched whole: anything else of the scheme is no link. */
export const ZOTERO = /^zotero:\/\/(?:open-pdf|select)\/(?:library|groups\/\d{1,12})\/items\/[A-Z0-9]{8}(?:\?(?:page=[A-Za-z0-9]{1,12}(?:&annotation=[A-Z0-9]{8})?|annotation=[A-Z0-9]{8}))?$/;

function linkOpen(href: string, ctx: DocContext): string {
  if (/^(https?:|mailto:)/i.test(href)) return `<a href="${esc(href)}" class="ext" target="_blank" rel="noopener noreferrer">`;
  if (ZOTERO.test(href)) return `<a href="${esc(href)}" class="zotero" title="Opens in Zotero">`;
  if (href.startsWith('#')) return '<a class="dead" title="A place inside this doc">';
  const to = resolvePath(ctx.path, href);
  return to && ctx.files.has(to) ? `<a href="${esc(ctx.routeTo(to))}" class="in">` : dead(href);
}

/** A picture: drawn from the hub when it is a picture file inside the `openspec` folder, else named in its place. */
function picture(src: string, alt: string, ctx: DocContext): string {
  // a progress page's picture under `media/` is one of the project's media
  const media = ctx.present ? mediaPath(src) : null;
  if (media !== null && isPicture(media)) return `<img src="${esc(ctx.present!.mediaUrl(media))}" alt="${esc(alt)}" loading="lazy">`;
  const to = resolvePath(ctx.path, src);
  if (to && isPicture(to)) return `<img src="${esc(ctx.assetUrl(src))}" alt="${esc(alt)}" loading="lazy">`;
  return `<span class="img-off" title="${esc(src)}">image not loaded: ${esc(alt || src)}</span>`;
}

/** The places a wiki embed's picture (`![[name.png]]`) is looked for, as paths written from the doc's folder, in this
 *  order: beside the doc, at the `openspec` folder's top, then in an `attachments` folder beside the doc and at the top, which
 *  are Obsidian's usual places. A name with a folder in it is looked for beside the doc and from the top only. Obsidian
 *  finds a picture anywhere in the vault; the hub serves one only by its path, so a picture elsewhere is named. */
export function embedPaths(from: string, target: string): string[] {
  const up = '../'.repeat(from.split('/').length - 1), out: string[] = [];
  for (const n of target.includes('/') ? [target] : [target, `attachments/${target}`]) {
    for (const w of [n, up + n]) if (!out.includes(w) && resolvePath(from, w)) out.push(w);
  }
  return out;
}

/** A wiki embed's picture: drawn from the first of its places the hub has (the rest are tried in turn, `data-try`). */
function embedded(target: string, alt: string, ctx: DocContext): string {
  const [first, ...rest] = embedPaths(ctx.path, target).filter((w) => isPicture(w));
  if (!first) return `<span class="img-off" title="${esc(target)}">image not loaded: ${esc(alt || target)}</span>`;
  const more = rest.length ? ` data-try="${esc(rest.map((w) => ctx.assetUrl(w)).join(' '))}"` : '';
  return `<img src="${esc(ctx.assetUrl(first))}" alt="${esc(alt)}" loading="lazy"${more}>`;
}

/** A wiki link to a page of the vault that is not in review (a math chapter, `[[05-math/<category>/<Chapter>]]`): its
 *  words as written, no link, and what it names in its title. */
const vaultPage = (target: string, label: string) => `<span class="wiki-out" title="A page of the vault, not in review: ${esc(target)}">${esc(label)}</span>`;

/** The item a wiki link names: a path from the doc or from the folder's top, with or without .md, or an item of that
 *  name anywhere among those in review. */
function wikiTarget(target: string, ctx: DocContext): string | null {
  const name = target.replace(/#.*$/, '').trim();
  if (!name) return null;
  for (const base of [resolvePath(ctx.path, name), resolvePath('x', name)]) {
    if (!base) continue;
    if (ctx.files.has(base)) return base;
    if (ctx.files.has(base + '.md')) return base + '.md';
  }
  const tail = '/' + name;
  for (const f of ctx.files) if (('/' + f).endsWith(tail) || ('/' + f).endsWith(tail + '.md')) return f;
  return null;
}

const TONE: Record<string, string> = {
  warning: 'warn', caution: 'warn', attention: 'warn', important: 'warn',
  danger: 'err', error: 'err', bug: 'err', failure: 'err', fail: 'err', missing: 'err',
  success: 'ok', check: 'ok', done: 'ok', quote: 'plain', cite: 'plain', example: 'plain',
};

type Md = InstanceType<typeof MarkdownIt>;
type Token = ReturnType<Md['parse']>[number];

/** The component library's names in a progress page: the calls written on one line, its boxes, and its blocks for a
 *  deck that a page hides or shows. `compare` is its one block component. */
export const PRESENT_LEAVES: ReadonlySet<string> = new Set(['chart', 'svg', 'html', 'splat', 'pointcloud', 'video']);
const PRESENT_BOXES = new Set(['note', 'tip', 'info', 'warning', 'danger']);
const PRESENT_HIDDEN = new Set(['speaker', 'deck-only']), PRESENT_SHOWN = new Set(['steps', 'docs-only']);

const calloutClass = (kind: string) => Object.hasOwn(TONE, kind) ? `callout callout-${TONE[kind]}` : 'callout';
const calloutTitle = (kind: string) => kind.charAt(0).toUpperCase() + kind.slice(1);

const ANNOTATION_COLOURS = {
  'hl-yellow': 0xffd400, 'hl-red': 0xff6666, 'hl-green': 0x5fb236, 'hl-blue': 0x2ea8e5,
  'hl-purple': 0xa28ae5, 'hl-magenta': 0xe56eee, 'hl-orange': 0xf19837, 'hl-grey': 0xaaaaaa,
};
export const isAnnotationColour = (name: string) => Object.hasOwn(ANNOTATION_COLOURS, name);

function nearestAnnotationColour(hex: string): string {
  const rgb = Number.parseInt(hex.slice(0, 6), 16);
  let nearest = '', distance = Infinity;
  for (const [name, colour] of Object.entries(ANNOTATION_COLOURS)) {
    const squared = [16, 8, 0].reduce((sum, shift) => sum + (((rgb >> shift) & 255) - ((colour >> shift) & 255)) ** 2, 0);
    if (squared < distance) { nearest = name; distance = squared; }
  }
  return nearest;
}

// These tags are Markdown syntax here. Keep unmatched marks as text and pair only within the
// same inline container so a highlight cannot cross a link, emphasis, or another inline element.
function obsidianTags(md: Md): void {
  const tag = /<(?:(\/mark)|(br(?: ?\/)?)|mark(?: style="background(?:-color)?:[ \t]*#([\da-f]{6}(?:[\da-f]{2})?)[ \t]*;?[ \t]*")?)>/iy;
  md.inline.ruler.before('html_inline', 'obsidian_tags', (state, silent) => {
    if (state.src[state.pos] !== '<') return false;
    tag.lastIndex = state.pos;
    const match = tag.exec(state.src);
    if (!match || tag.lastIndex > state.posMax) return false;
    if (!silent) {
      const [, close, br, hex] = match;
      if (br) state.push('hardbreak', 'br', 0);
      else {
        const token = state.push(close ? 'obsidian_mark_close' : 'obsidian_mark_open', '', 0);
        token.content = match[0];
        if (hex) token.attrSet('class', nearestAnnotationColour(hex));
      }
    }
    state.pos = tag.lastIndex;
    return true;
  });
  md.inline.ruler2.before('fragments_join', 'obsidian_marks', (state) => {
    const pending: Token[][] = [[]];
    for (const token of state.tokens) {
      if (token.nesting === 1) pending.push([]);
      if (token.nesting === -1) pending.pop();
      const same = pending.at(-1)!;
      if (token.type === 'obsidian_mark_open') {
        token.type = 'text';
        same.push(token);
      } else if (token.type === 'obsidian_mark_close') {
        token.type = 'text';
        const open = same.pop();
        if (open) {
          Object.assign(open, { type: 'mark_open', tag: 'mark', nesting: 1, content: '' });
          Object.assign(token, { type: 'mark_close', tag: 'mark', nesting: -1, content: '' });
        }
      }
    }
    return true;
  });
}

const PAPER_FIELD = /^(status|rate|interesting_rate|ai_score|code_url|project_url)::[ \t]*(.*)$/i;
type PaperFields = Partial<Record<'status' | 'rate' | 'interesting_rate' | 'ai_score' | 'code_url' | 'project_url', string>>;
type RenderEnv = { ctx: DocContext; fields: PaperFields; stateDrawn?: boolean };

function readPaperFields(rows: string[], from: number, to: number, fields: PaperFields): void {
  for (let i = from; i < to; i++) {
    const line = rows[i]!.trim().replace(/^(?:>[ \t]*)+/, '').replace(/^%%[ \t]*|[ \t]*%%$/g, '');
    const field = PAPER_FIELD.exec(line);
    if (field) fields[field[1]!.toLowerCase() as keyof PaperFields] = field[2]!.trim();
  }
}

function paperNumber(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function paperStars(value: string | undefined): string {
  const count = Math.max(0, Math.min(5, Math.round(paperNumber(value) ?? 0)));
  return `<span class="paper-stars" title="${count} of 5">${'★'.repeat(count)}${'☆'.repeat(5 - count)}</span>`;
}

/** A link field of the paper state as the card shows it: the words that open it, or the words for none (`None`, no line). */
function paperLink(value: string | undefined, ctx: DocContext, open: string, none: string): string {
  const url = value ?? '';
  return /^https?:\/\/\S+$/i.test(url) && URL.canParse(url) ? `${linkOpen(url, ctx)}${open}</a>` : none;
}

function paperStateCard({ fields, ctx }: RenderEnv, source: string): string {
  // a block of the five lines of before has no project_url: no page
  return '<div class="paper-state"><dl data-nodiff="">'
    + `<div><dt>Status</dt><dd><span class="paper-status">${esc(fields.status || '—')}</span></dd></div>`
    + `<div><dt>Rate</dt><dd>${paperStars(fields.rate)}</dd></div>`
    + `<div><dt>Interest</dt><dd>${paperStars(fields.interesting_rate)}</dd></div>`
    + `<div><dt>AI score</dt><dd>${paperNumber(fields.ai_score) ?? '—'}</dd></div>`
    + `<div><dt>Code</dt><dd>${paperLink(fields.code_url, ctx, 'Open code', 'no code')}</dd></div>`
    + `<div><dt>Project page</dt><dd>${paperLink(fields.project_url, ctx, 'Open page', 'no page')}</dd></div></dl>\n${source}</div>\n`;
}

interface Admonition { kind: string; title: string; titleLine?: number; collapse: 'open' | 'closed' | ''; body: Token[] }
const fenceLanguage = (t: Token): string => t.info.trim().split(/\s+/, 1)[0] ?? '';
const ADMONITION = /^ad-(.+)$/i;

/** The start of a line that is a field, `key:: value`. */
const FIELD = /^[\p{L}\p{N}_][\p{L}\p{N}_ -]*::/u;

// ---- formulas: $...$ in a line, $$...$$ in a line or on lines of its own ----
/** A formula as the page's markup: its source as text. The page draws it in the browser (math.ts); what cannot be drawn stays this text. */
const formula = (tex: string, display: boolean): string => `<span class="math" data-math="${display ? 'display' : 'inline'}">${esc(tex)}</span>`;

/** The formula that opens at `at` in `src`, and where it ends; null when the dollar sign there opens none (a price, a lone sign). */
function formulaAt(src: string, at: number): { tex: string; end: number; display: boolean } | null {
  if (src[at] !== '$') return null;
  const display = src[at + 1] === '$', from = at + (display ? 2 : 1);
  if (!display && /\s/.test(src[from] ?? ' ')) return null;
  for (let i = from; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\\') { i++; continue; }
    if (ch !== '$') continue;
    if (display) {
      if (src[i + 1] !== '$') continue;
      const tex = src.slice(from, i).trim();
      return tex ? { tex, end: i + 2, display } : null;
    }
    if (/\s/.test(src[i - 1]!) || /\d/.test(src[i + 1] ?? '')) continue;      // "$5 and $10": a sign after a space, or before a digit, closes nothing
    return { tex: src.slice(from, i), end: i + 1, display };
  }
  return null;
}

/** Plain words that may hold formulas (a question's text): the words escaped, each formula handed on as its source. */
export function mathText(text: string): string {
  let out = '', from = 0;
  for (let i = text.indexOf('$'); i >= 0; i = text.indexOf('$', i)) {
    if (i > 0 && text[i - 1] === '\\') { i++; continue; }
    const f = formulaAt(text, i);
    if (!f) { i++; continue; }
    out += esc(text.slice(from, i)) + formula(f.tex, f.display);
    from = i = f.end;
  }
  return markTurnsHtml(out + esc(text.slice(from)));
}

/** How deep a doc's blocks may nest (a list in a list counts two: the list and its item) before the rest is shown as written. */
export const NEST = 40;

/** The doc lines a block stands on, as an attribute of its element (`data-l="first-last"`), when the renderer knows them. */
const lines = (t: { attrGet(name: string): unknown }): string => { const l = t.attrGet('data-l'); return l ? ` data-l="${esc(String(l))}"` : ''; };
/** The first of a block's lines, as the line mark of what stands on it (a call's caption). */
const firstLine = (t: { attrGet(name: string): unknown }): string => { const n = /^\d+/.exec(String(t.attrGet('data-l') ?? ''))?.[0]; return n ? ` data-l="${n}-${n}"` : ''; };

/** In the place of a caption a figure of a progress page does not have: one line that says so and names the fix. It is
 *  the page's own (`data-nodiff`): no passage reads it. */
const noCaption = (tag: 'p' | 'span', fix: string): string => `<${tag} class="doc-nocaption" data-nodiff="">No caption: nothing to comment on. ${esc(fix)}</${tag}>`;

/** Where the first line of a component call holds its caption, as [start, end) in that line: the value of `caption` in
 *  its braces, read as the component library reads them (`name="value"`, `name='value'`, `name=value`; the last one
 *  written counts), else, for a block, its label in brackets (`:::compare[Before and after]`). Null when the call has
 *  none, or an empty one. */
export function captionAt(first: string, block: boolean): [number, number] | null {
  const head = /^(\s*:{2,}[a-z-]+)(\[[^\]]*\])?(\{[^}]*\})?\s*$/.exec(first);
  if (!head) return null;
  const label = head[2] ?? '', braces = head[3] ?? '', from = head[1]!.length + label.length + 1;
  let at: [number, number] | null = null, written = false;
  const re = /([A-Za-z_:][\w:.-]*)(?:=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`{}]+)))?/g;
  for (let m = re.exec(braces.slice(1, -1)); m; m = re.exec(braces.slice(1, -1))) {
    if (m[1] !== 'caption') continue;
    written = true;
    const value = m[2] ?? m[3] ?? m[4] ?? '', start = from + m.index + m[0].length - value.length - (m[4] === undefined ? 1 : 0);
    at = value.trim() && m[0].includes('=') ? [start, start + value.length] : null;
  }
  if (!written && block && label.slice(1, -1).trim()) at = [head[1]!.length + 1, head[1]!.length + label.length - 1];
  return at;
}

/** The caption a diagram block names after its language (```mermaid caption="…"), as the component library reads it. */
export function fenceCaption(info: string): string | undefined {
  const m = /\scaption=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`{}]+))/.exec(info);
  return m ? m[1] ?? m[2] ?? m[3] : undefined;
}

function build(): Md {
  const md = new MarkdownIt({ html: false, linkify: true, typographer: false, maxNesting: NEST });
  obsidianTags(md);

  // markdown-it drops what is nested deeper than its limit, and with it everything up to the end of what it was
  // reading. Nothing is dropped here: what lies deeper than the limit is shown as it is written.
  const tokenize = md.block.tokenize;
  md.block.tokenize = function (state, startLine, endLine) {
    if (state.level >= NEST) {
      const line = state.skipEmptyLines(startLine);
      if (line < endLine && state.sCount[line]! >= state.blkIndent) {
        const t = state.push('too_deep', 'div', 0);
        t.block = true;
        t.content = state.getLines(line, endLine, state.blkIndent, false);
        t.map = [line, endLine];
        state.line = endLine;
        return;
      }
    }
    tokenize.call(this, state, startLine, endLine);
  };
  // ==words== is a highlight, as ~~words~~ is a strike: the same delimiter rule with another sign. A worker marks so
  // the place in a doc that holds a point master decided. It carries no attribute; what is written inside is drawn inside.
  // A mark stands beside words, never inside code: `pred==gt` and `type(x)=="int"` are conditions. A run of signs opens
  // a mark only after the start, a space or an opening mark (a bracket, a quote, the sign of bold or italics), and
  // closes one only before the end, a space or closing punctuation. A straight quote and the signs of bold, italics and
  // strike go either way: they are passed over, so `"a"=="b"` stays as written and `"==ok=="` is a mark. Chinese and
  // Japanese, written without spaces between words, have nothing else to stand beside: their characters count as a space.
  // A run of signs is a sign, never a mark, when it is an operator in words: when no letter or digit stands between it
  // and the spaces around it (`"=="`, `(==)`, `[==]`, `==>`), when it touches `<` or `>` (`<==`, `==<b`), when it opens
  // right before a quoted value (`mode =="fast" when`), or when it closes right before a space and a number (`x== 3`).
  const EQ = 0x3d;
  const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff01-\uff0f\uff1a-\uff20]/u;
  const EITHER = /^["'*_~]$/;
  const opensAfter = (src: string, at: number): boolean => {
    let c = '';
    do { c = [...src.slice(Math.max(0, at - 2), at)].pop() ?? ''; at -= c.length; } while (c && EITHER.test(c));
    return !c || /\s/u.test(c) || CJK.test(c) || /[\p{Ps}\p{Pi}]/u.test(c);
  };
  const closesBefore = (src: string, at: number): boolean => {
    let c = '';
    do { c = [...src.slice(at, at + 2)][0] ?? ''; at += c.length; } while (c && EITHER.test(c));
    return !c || /\s/u.test(c) || CJK.test(c) || /[\p{Pe}\p{Pf}.,;:!?…]/u.test(c);
  };
  const WORD = /[\p{L}\p{N}]/u, SPACE = /\s/u;
  /** No letter or digit between the run src[from, to) and the spaces (or the ends) on either side of it. */
  const standsAlone = (src: string, from: number, to: number): boolean => {
    for (let i = from - 1; i >= 0 && !SPACE.test(src[i]!); i--) if (WORD.test(src[i]!)) return false;
    for (let i = to; i < src.length && !SPACE.test(src[i]!); i++) if (WORD.test(src[i]!)) return false;
    return true;
  };
  const ARROW = /[<>]/;
  const QUOTED_VALUE = /^(["'])[^"'\s]*\1(?![\p{L}\p{N}=])/u, NUMBER_AFTER = /^\s+[-+]?\p{N}/u;
  md.inline.ruler.before('emphasis', 'highlight', (state, silent) => {
    if (silent || state.src.charCodeAt(state.pos) !== EQ) return false;
    const scanned = state.scanDelims(state.pos, true);
    let len = scanned.length;
    if (len < 2) return false;
    const end = state.pos + len;
    const src = state.src, sign = standsAlone(src, state.pos, end) || ARROW.test(src[state.pos - 1] ?? '') || ARROW.test(src[end] ?? '');
    const open = !sign && scanned.can_open && opensAfter(src, state.pos) && !QUOTED_VALUE.test(src.slice(end));
    const close = !sign && scanned.can_close && closesBefore(src, end) && !NUMBER_AFTER.test(src.slice(end));
    if (len % 2) { state.push('text', '', 0).content = '='; len--; }
    for (let i = 0; i < len; i += 2) {
      state.push('text', '', 0).content = '==';
      state.delimiters.push({ marker: EQ, length: 0, token: state.tokens.length - 1, end: -1, open, close });
    }
    state.pos += scanned.length;
    return true;
  });
  md.inline.ruler2.before('emphasis', 'highlight', (state) => {
    const pair = (delimiters: typeof state.delimiters) => {
      const lone: number[] = [];
      for (const open of delimiters) {
        if (open.marker !== EQ || open.end === -1) continue;
        const close = delimiters[open.end]!;
        Object.assign(state.tokens[open.token]!, { type: 'mark_open', tag: 'mark', nesting: 1, markup: '==', content: '' });
        Object.assign(state.tokens[close.token]!, { type: 'mark_close', tag: 'mark', nesting: -1, markup: '==', content: '' });
        const before = state.tokens[close.token - 1];
        if (before?.type === 'text' && before.content === '=') lone.push(close.token - 1);
      }
      while (lone.length) {                              // a single sign left before a closing mark goes after it
        const i = lone.pop()!;
        let j = i + 1;
        while (j < state.tokens.length && state.tokens[j]!.type === 'mark_close') j++;
        j--;
        if (i !== j) [state.tokens[i], state.tokens[j]] = [state.tokens[j]!, state.tokens[i]!];
      }
    };
    pair(state.delimiters);
    for (const meta of state.tokens_meta) if (meta?.delimiters) pair(meta.delimiters);
    return true;
  });

  md.renderer.rules.too_deep = (tokens, idx) => `<div class="too-deep"${lines(tokens[idx]!)}><p class="too-deep-why" data-nodiff="">Nested deeper than the page draws (${NEST} levels): what follows is shown as it is written.</p>`
    + `<pre><code>${esc(tokens[idx]!.content)}</code></pre></div>\n`;

  md.renderer.rules.link_open = (tokens, idx, _o, env) => linkOpen(String(tokens[idx]!.attrGet('href') ?? ''), ctxOf(env));
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const t = tokens[idx]!, ctx = ctxOf(env), alt = self.renderInlineAsText(t.children ?? [], options, env);
    const drawn = picture(String(t.attrGet('src') ?? ''), alt, ctx);
    if (!ctx.present) return drawn;
    // a progress page's picture has its caption under it, as the doc's own text: its title, else, for a picture alone
    // in its paragraph (a figure), its words in brackets
    const alone = !!(t.meta as { alone?: boolean } | null)?.alone, caption = (String(t.attrGet('title') ?? '') || (alone ? alt : '')).trim();
    if (caption) return `<span class="doc-fig">${drawn}<span class="doc-caption">${esc(caption)}</span></span>`;
    return alone ? `<span class="doc-fig">${drawn}${noCaption('span', 'Write what the picture shows in its brackets: ![…](…)')}</span>` : drawn;
  };
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const t = tokens[idx]!, lang = fenceLanguage(t), kind = lang.toLowerCase();
    const code = `<pre${lines(t)}${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(t.content)}</code></pre>`;
    if (kind === 'dataviewjs' || kind === 'dataview') {
      const doc = env as RenderEnv;
      const source = `<details class="dataview-source"><summary data-nodiff="">Dataview script · not run on this page</summary>\n${code}\n</details>\n`;
      if (doc.stateDrawn || !Object.keys(doc.fields).length) return source;
      doc.stateDrawn = true;
      return paperStateCard(doc, source);
    }
    const ad = t.meta?.admonition as Admonition | undefined;
    if (ad) {
      const title = esc(ad.title), body = self.render(ad.body, options, env);
      const titleLine = ad.titleLine === undefined ? '' : ` data-l="${ad.titleLine}-${ad.titleLine}"`;
      const contents = ad.collapse
        ? `<details${ad.collapse === 'open' ? ' open' : ''}><summary class="callout-title"${titleLine}>${title}</summary>\n${body}</details>\n`
        : `<div class="callout-title"${titleLine}>${title}</div>\n${body}`;
      return `<blockquote class="${calloutClass(ad.kind)}"${lines(t)}>\n${contents}</blockquote>\n`;
    }
    // a mermaid block is drawn by the page (diagram.ts); its source stays the doc's text beside the drawing
    if (kind === 'mermaid') {
      // on a progress page its caption stands after the language (```mermaid caption="…"), and is drawn under it
      const caption = ctxOf(env).present ? (fenceCaption(t.info) ?? '').trim() : null;
      const under = caption === null ? '' : caption ? `<figcaption${firstLine(t)}>${esc(caption)}</figcaption>` : noCaption('p', 'Write one after the language: ```mermaid caption="…"');
      // each line of the source carries its own line of the file: a comment on a part of the drawing names that line
      const first = Number(/^\d+/.exec(String(t.attrGet('data-l') ?? ''))?.[0] ?? 0);
      const source = t.content.split('\n').map((line, i) => (first && line.trim() ? `<span data-l="${first + 1 + i}-${first + 1 + i}">${esc(line)}</span>` : esc(line))).join('\n');
      return `<div class="doc-diagram" data-diagram=""><pre${lines(t)} data-lang="mermaid" data-diagram-source=""><code>${source}</code></pre>${under}</div>\n`;
    }
    return `${code}\n`;
  };
  md.renderer.rules.table_open = (tokens, idx) => {
    let cols = 0;
    for (let i = idx + 1; i < tokens.length && tokens[i]!.type !== 'tr_close'; i++) if (tokens[i]!.type === 'th_open') cols++;
    return `<div class="table-wrap"${lines(tokens[idx]!)} data-cols="${cols}"><table>\n`;
  };
  md.renderer.rules.table_close = () => '</table></div>\n';

  md.inline.ruler.before('escape', 'math', (state, silent) => {
    const f = formulaAt(state.src.slice(0, state.posMax), state.pos);
    if (!f) return false;
    if (!silent) state.push('math', '', 0).meta = f;
    state.pos = f.end;
    return true;
  });
  md.renderer.rules.math = (tokens, idx) => { const f = tokens[idx]!.meta as { tex: string; display: boolean }; return formula(f.tex, f.display); };
  md.block.ruler.before('paragraph', 'math_block', (state, startLine, endLine, silent) => {
    const row = (n: number) => state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]!).trimEnd();
    if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
    const first = row(startLine);
    if (!first.startsWith('$$')) return false;
    let tex = '', next = startLine + 1;
    if (first.length > 4 && first.endsWith('$$')) tex = first.slice(2, -2);
    else {
      const rows = [first.slice(2)];
      let closed = false;
      for (; next < endLine && !closed; next++) {
        const r = row(next);
        if (!r) break;                                   // an empty line ends a paragraph, and a formula holds none
        closed = r.endsWith('$$');
        rows.push(closed ? r.slice(0, -2) : r);
      }
      if (!closed) return false;
      tex = rows.join('\n');
    }
    tex = tex.trim();
    if (!tex) return false;
    if (silent) return true;
    const t = state.push('math_block', 'p', 0);
    t.block = true;
    t.content = tex;
    t.map = [startLine, next];
    state.line = next;
    return true;
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.renderer.rules.math_block = (tokens, idx) => `<p class="math-block"${lines(tokens[idx]!)}>${formula(tokens[idx]!.content, true)}</p>\n`;

  // A progress page's component calls (the syntax of the component library, .dev/present). A call on a line of its
  // own (`::chart{…}`) and a block component (`:::compare{…}` … `:::`) become a block that keeps its source as the
  // doc's text, as a mermaid block does, and is drawn in place by the library's component (present.ts). The library's
  // boxes are callouts; of its blocks for a deck, `speaker` and `deck-only` are not shown, `steps` and `docs-only`
  // show their content. Any other document reads these lines as text, as before.
  md.block.ruler.before('fence', 'present', (state, startLine, endLine, silent) => {
    if (!ctxOf(state.env).present) return false;
    const row = (n: number) => state.src.slice(state.bMarks[n]! + state.tShift[n]!, state.eMarks[n]!).trimEnd();
    if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
    const first = row(startLine);
    if (!first.startsWith('::')) return false;
    const leaf = /^::([a-z]+)(?:\[[^\]]*\])?(?:\{[^}]*\})?$/.exec(first);
    if (leaf && PRESENT_LEAVES.has(leaf[1]!)) {
      if (silent) return true;
      const t = state.push('present_call', 'div', 0);
      t.block = true; t.content = first; t.meta = { name: leaf[1] }; t.map = [startLine, startLine + 1];
      state.line = startLine + 1;
      return true;
    }
    const open = /^(:{3,})([a-z-]+)(?:\[([^\]]*)\])?(?:\{[^}]*\})?$/.exec(first);
    if (!open) return false;
    const name = open[2]!, box = PRESENT_BOXES.has(name), hidden = PRESENT_HIDDEN.has(name);
    if (name !== 'compare' && !box && !hidden && !PRESENT_SHOWN.has(name)) return false;
    let next = startLine + 1;
    for (; next < endLine; next++) if (/^:{3,}$/.test(row(next))) break;
    if (next >= endLine) return false;                  // a block that is never closed is text
    if (silent) return true;
    if (name === 'compare') {
      const t = state.push('present_call', 'div', 0);
      t.block = true; t.meta = { name }; t.map = [startLine, next + 1];
      t.content = state.getLines(startLine, next + 1, state.blkIndent, false).trimEnd();
    } else if (!hidden) {
      const oldParent = state.parentType, oldMax = state.lineMax;
      if (box) {
        const o = state.push('present_box_open', 'blockquote', 1);
        o.block = true; o.map = [startLine, next + 1]; o.meta = { kind: name, title: open[3] ?? '' };
      }
      state.lineMax = next;
      state.md.block.tokenize(state, startLine + 1, next);
      state.lineMax = oldMax; state.parentType = oldParent;
      if (box) state.push('present_box_close', 'blockquote', -1).block = true;
    }
    state.line = next + 1;
    return true;
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.renderer.rules.present_call = (tokens, idx) => {
    const t = tokens[idx]!, name = String((t.meta as { name: string }).name), src = t.content;
    // `data-diagram`: like a diagram, the block is compared by its source, and its drawing is the page's own
    const open = `<div class="doc-call" data-diagram="" data-call="${esc(name)}"><pre${lines(t)} data-lang="present" data-diagram-source="">`;
    // The caption is the part of the source the page shows as the component's caption: the same characters, in their
    // place in the source, so a comment on the caption is a comment on those words of the call, and a changed caption
    // is marked in it. The source around it is shown only when there is a reason (present.ts, doc.css).
    const at = captionAt(src.split('\n', 1)[0]!, name === 'compare');
    if (!at) return `${open}<code>${esc(src)}</code></pre>${noCaption('p', 'Write one in the call: caption="…"')}</div>\n`;
    return `${open}<code>${esc(src.slice(0, at[0]))}</code><figcaption${firstLine(t)}>${esc(src.slice(at[0], at[1]))}</figcaption><code>${esc(src.slice(at[1]))}</code></pre></div>\n`;
  };
  // a picture alone in its paragraph is a figure of a progress page (the image rule gives it its caption)
  md.core.ruler.after('inline', 'figures', (state) => {
    if (!ctxOf(state.env).present) return;
    const t = state.tokens;
    for (let i = 1; i < t.length; i++) {
      if (t[i]!.type !== 'inline' || t[i - 1]!.type !== 'paragraph_open') continue;
      const parts = (t[i]!.children ?? []).filter((c) => !(c.type === 'softbreak' || (c.type === 'text' && !c.content.trim())));
      if (parts.length === 1 && parts[0]!.type === 'image') parts[0]!.meta = { ...(parts[0]!.meta as object | null), alone: true };
    }
  });
  md.renderer.rules.present_box_open = (tokens, idx) => {
    const t = tokens[idx]!, m = t.meta as { kind: string; title: string };
    return `<blockquote class="${calloutClass(m.kind === 'danger' ? 'error' : m.kind)}"${lines(t)}>\n<div class="callout-title">${esc(m.title || calloutTitle(m.kind))}</div>\n`;
  };
  md.renderer.rules.present_box_close = () => '</blockquote>\n';

  // [[target]] and [[target|label]]; ![[picture]] embeds a picture of the `openspec` folder
  md.inline.ruler.before('link', 'wikilink', (state, silent) => {
    const src = state.src, embed = src.charCodeAt(state.pos) === 0x21, at = state.pos + (embed ? 1 : 0);
    if (src.charCodeAt(at) !== 0x5b || src.charCodeAt(at + 1) !== 0x5b) return false;
    const end = src.indexOf(']]', at + 2);
    const inner = end < 0 ? '' : src.slice(at + 2, end);
    if (!inner.trim() || /[[\]\n]/.test(inner)) return false;
    if (!silent) {
      const bar = inner.indexOf('|'), target = (bar < 0 ? inner : inner.slice(0, bar)).trim();
      state.push('wikilink', '', 0).meta = { target, label: (bar < 0 ? target : inner.slice(bar + 1)).trim() || target, embed };
    }
    state.pos = end + 2;
    return true;
  });
  md.renderer.rules.wikilink = (tokens, idx, _o, env) => {
    const { target, label, embed } = tokens[idx]!.meta as { target: string; label: string; embed: boolean };
    const ctx = ctxOf(env);
    if (embed && isPicture(target)) return embedded(target, label, ctx);
    const to = wikiTarget(target, ctx);
    return to ? `<a href="${esc(ctx.routeTo(to))}" class="in">${esc(label)}</a>` : vaultPage(target, label);
  };

  // %% … %% is Obsidian's comment: hidden, as Obsidian hides it. A paper's note marks its regions with them
  // (`%% begin review %%` … `%% end review %%`) and keeps its state in one. On lines of their own (one or several
  // comments, or one over several lines) they are no block; inside a line they are no words. A comment that is not
  // closed, or would close only past a code fence, is shown as written: nothing is hidden by a lone sign.
  md.block.ruler.before('paragraph', 'comment', (state, startLine, endLine, silent) => {
    if (state.sCount[startLine]! - state.blkIndent >= 4) return false;
    const start = (n: number) => state.bMarks[n]! + state.tShift[n]!, src = state.src;
    let line = startLine, pos = start(line);
    if (!src.startsWith('%%', pos)) return false;
    for (;;) {                                             // a comment opens at `pos`, on `line`
      let close = -1;
      for (let from = pos + 2; line < endLine; from = start(++line)) {
        if (line > startLine && /^(`{3,}|~{3,})/.test(src.slice(start(line), state.eMarks[line]!))) return false;
        const i = src.indexOf('%%', from);
        if (i >= 0 && i + 2 <= state.eMarks[line]!) { close = i; break; }
      }
      if (close < 0) return false;
      const rest = src.slice(close + 2, state.eMarks[line]!), more = rest.search(/\S/);
      if (more < 0) break;                                 // the line ends with the comment
      if (!rest.startsWith('%%', more)) return false;      // words after it: a paragraph, whose comment is inline
      pos = close + 2 + more;
    }
    if (silent) return true;
    const t = state.push('comment', '', 0);
    t.block = true;
    t.map = [startLine, line + 1];
    state.line = line + 1;
    return true;
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
  md.renderer.rules.comment = () => '';
  md.inline.ruler.before('escape', 'comment', (state) => {
    const src = state.src, at = state.pos;
    if (src.charCodeAt(at) !== 0x25 || src.charCodeAt(at + 1) !== 0x25) return false;
    const close = src.indexOf('%%', at + 2);
    if (close < 0 || close + 2 > state.posMax) return false;
    state.pos = close + 2;
    return true;
  });

  // key:: value on a line of its own is a field (Dataview's, as a paper's state is written: `> ai_score:: 7`); each keeps
  // its line, as in Obsidian, instead of running on with the line before.
  md.core.ruler.after('inline', 'fields', (state) => {
    for (const t of state.tokens) {
      const c = t.children;
      if (t.type !== 'inline' || !c) continue;
      for (let i = 0; i + 1 < c.length; i++) if (c[i]!.type === 'softbreak' && c[i + 1]!.type === 'text' && FIELD.test(c[i + 1]!.content)) c[i]!.type = 'hardbreak';
    }
  });

  // a paragraph that is one picture and nothing else is a figure: it may be wider than a line of prose (styles/doc.css,
  // "the reading column")
  md.core.ruler.after('inline', 'figure', (state) => {
    const t = state.tokens;
    for (let i = 1; i < t.length; i++) {
      const c = t[i]!.children;
      if (t[i]!.type !== 'inline' || t[i - 1]!.type !== 'paragraph_open' || c?.length !== 1) continue;
      const one = c[0]!, embed = one.type === 'wikilink' ? one.meta as { target: string; embed: boolean } : null;
      if (one.type === 'image' || (embed?.embed && isPicture(embed.target))) t[i - 1]!.attrJoin('class', 'doc-figure');
    }
  });

  // > [!kind] Title
  md.core.ruler.after('block', 'callout', (state) => {
    const t = state.tokens;
    for (let i = 0; i + 2 < t.length; i++) {
      const inline = t[i + 2]!;
      if (t[i]!.type !== 'blockquote_open' || t[i + 1]!.type !== 'paragraph_open' || inline.type !== 'inline') continue;
      const m = /^\[!([A-Za-z]+)\][+-]?[ \t]*([^\n]*)(?:\n|$)/.exec(inline.content);
      if (!m) continue;
      const kind = m[1]!.toLowerCase();
      t[i]!.attrSet('class', calloutClass(kind));
      inline.content = inline.content.slice(m[0].length);
      if (!inline.content) { t[i + 1]!.hidden = true; t[i + 3]!.hidden = true; }
      const title = new state.Token('html_block', '', 0);
      title.content = `<div class="callout-title">${esc(m[2]!.trim() || calloutTitle(kind))}</div>\n`;
      t.splice(i + 1, 0, title);
    }
  });

  // - [ ] open   - [x] done
  md.core.ruler.after('inline', 'tasks', (state) => {
    const t = state.tokens;
    for (let i = 2; i < t.length; i++) {
      const inline = t[i]!, first = inline.children?.[0];
      if (inline.type !== 'inline' || t[i - 1]!.type !== 'paragraph_open' || t[i - 2]!.type !== 'list_item_open' || !first || first.type !== 'text') continue;
      const m = /^\[([ xX])\]\s+/.exec(first.content);
      if (!m) continue;
      first.content = first.content.slice(m[0].length);
      const box = new state.Token('html_inline', '', 0);
      box.content = `<span class="cbx"${m[1] === ' ' ? '' : ' data-on'}></span>`;
      inline.children!.unshift(box);
      t[i - 2]!.attrJoin('class', 'task');
    }
  });
  return md;
}

let md: Md | null = null;

/** The properties block some docs open with (--- key: value ---), taken out of the text. */
export function splitFrontmatter(src: string): { properties: [string, string][]; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(src);
  if (!m) return { properties: [], body: src };
  const properties: [string, string][] = [];
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_][^:]*):\s*(.*)$/.exec(line);
    if (kv) properties.push([kv[1]!.trim(), kv[2]!.trim()]);
    else if (line.trim() && properties.length) {
      const last = properties[properties.length - 1]!;
      last[1] = (last[1] + ' ' + line.trim()).trim();
    }
  }
  return { properties, body: src.slice(m[0].length) };
}

function parseAdmonition(parser: Md, content: string, kind: string, env: RenderEnv, fenceLine: number | undefined, depth: number): Admonition {
  const rows = content.split('\n');
  let title = calloutTitle(kind), titleLine = fenceLine, collapse: Admonition['collapse'] = '', start = 0;
  for (; start < rows.length; start++) {
    const option = /^(title|collapse|icon|color):[ \t]*(.*)$/i.exec(rows[start]!.trim());
    if (!option) break;
    const key = option[1]!.toLowerCase(), value = option[2]!;
    if (key === 'title' && value) {
      title = value;
      if (fenceLine !== undefined) titleLine = fenceLine + 1 + start;
    } else if (key === 'collapse') {
      const fold = value.toLowerCase();
      collapse = fold === 'open' ? 'open' : /^(?:closed?|collapsed)$/.test(fold) ? 'closed' : '';
    }
  }
  if (start < rows.length && !rows[start]!.trim()) start++;
  const first = fenceLine === undefined ? undefined : fenceLine + 1 + start;
  return { kind, title, titleLine, collapse, body: parseBlocks(parser, rows.slice(start).join('\n'), env, first, depth) };
}

function parseBlocks(parser: Md, text: string, env: RenderEnv, firstLine: number | undefined, depth = 0): Token[] {
  const tokens = parser.parse(text, { ctx: env.ctx }), rows = text.split(/\r\n?|\n/);
  let from = 0;
  for (const t of tokens) {
    if (!t.map || !t.block || t.type === 'inline' || t.nesting < 0) continue;
    const [start, end] = t.map;
    const line = firstLine === undefined ? undefined : firstLine + start;
    if (firstLine !== undefined) {
      let last = end - 1;                                 // trailing empty lines lie outside the block
      while (last > start && !(rows[last] ?? '').trim()) last--;
      t.attrSet('data-l', `${line}-${firstLine + last}`);
    }
    if (t.type !== 'fence' && t.type !== 'code_block' && t.type !== 'too_deep') continue;
    // The fields can be inside hidden comments. Skip literal code, and read callout bodies in source order.
    readPaperFields(rows, from, start, env.fields);
    from = end;
    const ad = t.type === 'fence' && ADMONITION.exec(fenceLanguage(t));
    if (ad && depth < NEST) t.meta = { admonition: parseAdmonition(parser, t.content, ad[1]!.toLowerCase(), env, line, depth + 1) };
  }
  readPaperFields(rows, from, rows.length, env.fields);
  return tokens;
}

/** A piece of a doc's text (no properties block) as markup. `firstLine`: the doc line the piece starts on; given, every
 *  block's element says which doc lines it stands on (`data-l`), which a comment's passage takes as its lines. */
export function renderBody(text: string, ctx: DocContext, firstLine?: number): string {
  md ??= build();
  const env: RenderEnv = { ctx, fields: {} }, tokens = parseBlocks(md, text, env, firstLine);
  return markTurnsHtml(md.renderer.render(tokens, md.options, env));
}

/** A whole doc as markup, each block carrying the file lines it stands on, and its properties block apart. */
export function renderDoc(src: string, ctx: DocContext): Rendered {
  const { properties, body } = splitFrontmatter(src), offset = src.slice(0, src.length - body.length).split('\n').length - 1;
  return { html: renderBody(body, ctx, offset + 1), properties };
}

/** A whole doc as markup without the lines (for the tests of the rules themselves). */
export function renderMarkdown(src: string, ctx: DocContext): Rendered {
  const { properties, body } = splitFrontmatter(src);
  return { html: renderBody(body, ctx), properties };
}
