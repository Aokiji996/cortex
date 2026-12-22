// The page's places and their addresses (the part after #), so a place can be reloaded,
// bookmarked and reached with the browser's back button. The hub's file server answers 404 for
// any path it has no file for, so every place lives after the #.
//
// | Place | Address |
// |---|---|
// | the inbox | `#/inbox` |
// | the projects | `#/projects` |
// | a project | `#/p/<id>` |
// | a worktree of it | `#/p/<id>/w/<worktree>` |
// | a file: an item in review, or a file of an `openspec` folder read only | `#/p/<id>/i/<name>` |
// | the same, opened at some of its lines (a source a comment on a paper's PDF was found in) | `#/p/<id>/i/<name>/L<first>-<last>` |
// | the pictures of one folder as a grid | `#/p/<id>/g/<worktree>:<folder>` |
// | a question | `#/q/<id>` |
// | the vault, or one file of it | `#/vault`, `#/vault/<path>` |
// | the merged progress pages, or one of them | `#/progress`, `#/progress/<project>/<page>` |
// | one of the read views | `#/read/<entry>`, with what its own view keeps after it: `/<rest>`, `?<query>` |
//
// A file's name is the hub's name of its item, `<worktree>:<path>`, with nothing before the colon
// for a file of the merged docs (src/names.ts). It is one encoded part of the address.
export type Route =
  | { view: 'inbox' }
  | { view: 'projects' }
  | { view: 'project'; project: string }
  /** One worktree's own page. */
  | { view: 'worktree'; project: string; worktree: string }
  /** `lines`: a text opened at these lines, shown for a moment. */
  | { view: 'item'; project: string; item: string; lines?: [number, number] }
  /** The pictures of one folder of an `openspec` folder as a grid: `worktree` is '' for the merged docs, `folder` ''
   *  for the folder's top. */
  | { view: 'grid'; project: string; worktree: string; folder: string }
  | { view: 'question'; id: number }
  /** The vault: its tree, or with `path` one file of it. */
  | { view: 'vault'; path?: string }
  /** The merged progress pages: their list, or with `project` and `page` (its name without `.md`) one of them. */
  | { view: 'progress'; project?: string; page?: string }
  /** One of the read views (src/read); `rest` (the path after it) and `query` (after `?`) are kept whole, as written, for the view's own use. */
  | { view: 'entry'; entry: 'library' | 'math' | 'candidates' | 'console' | 'learn'; rest?: string; query?: string };

const enc = encodeURIComponent;
const dec = (s: string): string | null => { try { return decodeURIComponent(s); } catch { return null; } };

export function formatRoute(r: Route): string {
  switch (r.view) {
    case 'inbox': return '#/inbox';
    case 'projects': return '#/projects';
    case 'project': return `#/p/${enc(r.project)}`;
    case 'worktree': return `#/p/${enc(r.project)}/w/${enc(r.worktree)}`;
    // the name is one encoded part: it holds `/` and `:`
    case 'item': return `#/p/${enc(r.project)}/i/${enc(r.item)}${r.lines ? `/L${r.lines[0]}-${r.lines[1]}` : ''}`;
    case 'grid': return `#/p/${enc(r.project)}/g/${enc(`${r.worktree}:${r.folder}`)}`;
    case 'question': return `#/q/${r.id}`;
    case 'vault': return r.path ? `#/vault/${enc(r.path)}` : '#/vault';
    case 'progress': return r.project && r.page ? `#/progress/${enc(r.project)}/${enc(r.page)}` : '#/progress';
    case 'entry': return `#/read/${r.entry}${r.rest ? `/${r.rest}` : ''}${r.query ? `?${r.query}` : ''}`;
  }
}

/** The place an address names; one that does not read (a part that does not decode, an unknown shape) is the inbox. */
export function parseRoute(hash: string): Route {
  const whole = hash.replace(/^#\/?/, '');
  if (!whole) return { view: 'inbox' };
  if (whole === 'read' || whole.startsWith('read/') || whole.startsWith('read?')) return readPlace(whole.slice(4));
  const parts = whole.split('/').map(dec);
  if (parts.some((p) => p === null)) return { view: 'inbox' };
  const [head, a, mark, b, ...rest] = parts as string[];
  if (head === 'projects' && a === undefined) return { view: 'projects' };
  if (head === 'vault' && mark === undefined) return a ? { view: 'vault', path: a } : { view: 'vault' };
  if (head === 'progress') {
    if (a === undefined) return { view: 'progress' };
    if (a && mark && b === undefined) return { view: 'progress', project: a, page: mark };
    return { view: 'inbox' };
  }
  if (head === 'q' && a && /^[1-9][0-9]{0,15}$/.test(a) && mark === undefined) return { view: 'question', id: Number(a) };
  if (head === 'p' && a) {
    if (mark === undefined) return { view: 'project', project: a };
    if (mark === 'i' && b && !rest.length) return { view: 'item', project: a, item: b };
    if (mark === 'i' && b && rest.length === 1) {
      const m = /^L([1-9][0-9]{0,6})-([1-9][0-9]{0,6})$/.exec(rest[0]!);
      if (m && Number(m[2]) >= Number(m[1])) return { view: 'item', project: a, item: b, lines: [Number(m[1]), Number(m[2])] };
    }
    if (mark === 'w' && b && !rest.length) return { view: 'worktree', project: a, worktree: b };
    if (mark === 'g' && b !== undefined && !rest.length) {
      const at = b.indexOf(':');
      if (at >= 0) return { view: 'grid', project: a, worktree: b.slice(0, at), folder: b.slice(at + 1) };
    }
  }
  return { view: 'inbox' };
}

const READ_ENTRIES = ['library', 'math', 'candidates', 'console', 'learn'] as const;

/** A place of the read views: `after` is what follows `#/read`, undecoded. No entry named is the Library; one the
 *  page has no view for is the inbox. */
function readPlace(after: string): Route {
  const q = after.indexOf('?'), path = (q < 0 ? after : after.slice(0, q)).replace(/^\//, ''), query = q < 0 ? '' : after.slice(q + 1);
  const [sub = '', ...more] = path.split('/');
  if (!sub) return { view: 'entry', entry: 'library' };
  const entry = READ_ENTRIES.find((e) => e === sub);
  if (!entry) return { view: 'inbox' };
  const rest = more.join('/');
  return { view: 'entry', entry, ...(rest ? { rest } : {}), ...(query ? { query } : {}) };
}

export const sameRoute = (a: Route, b: Route): boolean => formatRoute(a) === formatRoute(b);

/** The project a place belongs to; '' for a place of no project. */
export const projectOf = (r: Route): string =>
  (r.view === 'project' || r.view === 'worktree' || r.view === 'item' || r.view === 'grid' ? r.project : '');
