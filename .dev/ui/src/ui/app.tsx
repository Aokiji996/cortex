// The shell: the top bar (the name, Send the feedback, the away switch, the connection, the settings
// gear with Notify, Theme, Layout and Keys), the side menu (the inbox, the vault, the progress pages, the projects with what
// waits in each and, unfolded, their worktrees and merged docs, the legend), the route's view, and
// the notices. Under `large` (src/layout.ts) the side menu is a drawer behind the menu's button; an expanded window has
// the rail of the page's places in its room (ui/rail.tsx).
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { awayLine } from '../away.ts';
import { rootZoom, under, type Size } from '../layout.ts';
import { PhoneHead } from './phone.tsx';
import { SideWidth } from '../side.ts';
import { allRows, waitingByProject } from '../inbox.ts';
import { plural } from '../text.ts';
import { ReadEntry, ReadSide, readRowCount, startRead } from '../read/entries.tsx';
import type { State, Store } from '../store.ts';
import { Icon } from './icons.tsx';
import { InboxView } from './inbox.tsx';
import { AwayBar, AwayRow } from './away.tsx';
import { GridView } from './grid.tsx';
import { NeedNotices } from './notices.tsx';
import { Empty, href, Words } from './parts.tsx';
import { ProgressView } from './progress.tsx';
import { ProjectsView, ProjectView } from './projects.tsx';
import { Rail } from './rail.tsx';
import { QuestionCard } from './question.tsx';
import { KeysList, useKeys } from './keys.tsx';
import { ReviewView } from './review.tsx';
import { SendBar } from './send.tsx';
import { useSize } from './size.ts';
import { LayoutRow } from './tune.tsx';
import { ProjectBranch, TreeLegend } from './tree.tsx';
import { VaultView } from './vault.tsx';
import { WorktreeView } from './worktree.tsx';
import { WritingRow } from './writing.tsx';

const CONN = { connecting: 'Connecting', live: 'Live', lost: 'Not connected' } as const;

export function App({ store }: { store: Store }) {
  const [, redraw] = useState(0);
  useEffect(() => store.subscribe(() => redraw((n) => n + 1)), [store]);
  const s = store.state, rows = allRows(s.inbox, s.notices), waiting = waitingByProject(rows), total = rows.length + readRowCount(s);
  useEffect(() => startRead(store), [store]);      // the read views' rows of the inbox count from the start (src/read)
  useEffect(() => { document.title = total ? `(${total}) Cortex` : 'Cortex'; }, [total]);
  const r = s.route, openPath = r.view === 'item' ? `${r.project}\u001f${r.item}` : '';
  useEffect(() => {                                     // the open file's row is brought into sight in the side menu
    if (!openPath) return;
    const t = window.setTimeout(() => document.querySelector('.side .ft-file[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }), 60);
    return () => window.clearTimeout(t);
  }, [openPath, Object.keys(s.trees).length]);
  useKeys(store);                                      // the keys, and a click outside the list or the settings closing it
  const [width, setWidth] = useState<SideWidth | null>(null);
  useEffect(() => {                                    // the side menu's width (src/side.ts)
    const w = new SideWidth(document.getElementById('side')!);
    setWidth(w);
    return () => w.stop();
  }, []);
  useEffect(() => { if (s.projectsListed) width?.ready(); }, [width, s.projectsListed]);
  const size = useSize(), phone = size === 'compact', unfolded = s.projects.some((p) => s.unfolded[p.id]);
  useDrawers(s, store, size);
  const menuOver = s.drawer === 'side' && !phone && under(size, 'large');
  return <div class="app" data-size={size} data-conn={s.conn} data-drawer={s.drawer || undefined}>
    <a class="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
    <header class="topbar">
      <button type="button" class="icon-btn menu-btn" aria-label="Menu" title="The side menu" data-warn={phone && s.notifyState && awayLine(s.notifyState).tone === 'warn' ? '' : undefined} aria-expanded={s.drawer === 'side'} aria-controls="side"
        onClick={() => store.setDrawer(s.drawer === 'side' ? '' : 'side')}><Icon n="menu" />{phone && total > 0 && <span class="need menu-need" title={`${plural(total, 'thing')} wait${total === 1 ? 's' : ''} for you`}>{total}</span>}</button>
      {!phone && <div class="brand"><span class="brand-mark"><Icon n="hub" /></span><span class="brand-name">Cortex</span></div>}
      <span class="spacer" />
      <div class="topbar-right">
        <SendBar s={s} store={store} />
        {!phone && <AwayBar s={s} store={store} />}
        {/* in a phone's window the away switch, the connection and the settings stand in the menu */}
        {!phone && <span class="conn" data-conn={s.conn} role="status"><span class="dot" />{CONN[s.conn]}</span>}
        {!phone && <div class="pop-wrap">
          <button type="button" class="icon-btn" id="settingsBtn" aria-label="Settings" title="Settings" aria-expanded={s.pop === 'settings'} aria-controls="settingsPop"
            onClick={() => store.setPop(s.pop === 'settings' ? '' : 'settings')}><Icon n="gear" /></button>
          {s.pop === 'settings' && <Settings s={s} store={store} />}
        </div>}
      </div>
    </header>
    <WritingRow s={s} store={store} />
    {size === 'expanded' && <Rail s={s} rows={total} covered={!!s.drawer} />}
    <Side s={s} rows={total} waiting={waiting} unfolded={unfolded} store={store} phone={phone} />
    {width && <SideEdge width={width} covered={s.drawer === 'margin'} />}
    {s.drawer && !phone && <div class="scrim" aria-hidden="true" onClick={() => store.setDrawer('')} />}
    <main class="main" id="main" tabIndex={-1} inert={menuOver}>
      {s.conn === 'connecting' && <div class="line line-connecting" role="status"><Icon n="hub" />Connecting to the hub</div>}
      {s.conn === 'lost' && (s.tabsOpen >= 6
        ? <div class="line line-lost" data-what="tabs" role="alert"><Icon n="alert" />This browser has {s.tabsOpen} Cortex tabs open and cannot connect one more: close one of them.</div>
        : <div class="line line-lost" role="alert"><Icon n="alert" />The hub does not answer. Trying again.</div>)}
      {s.conn === 'live' && s.listsFailed && <div class="line line-lost" data-what="lists" role="alert"><Icon n="alert" />The hub's lists cannot be read: trying again</div>}
      {s.newer && !s.pageUpdated && <div class="line line-updated" data-what="newer" role="status"><Icon n="alert" />A newer page is live.
        <button type="button" class="btn-link" onClick={() => location.reload()}>Reload</button></div>}
      {s.pageUpdated && <div class="line line-updated" data-what="page" role="status"><Icon n="alert" />The page was updated since this tab was opened: reload.
        <button type="button" class="btn-link" onClick={() => location.reload()}>Reload</button></div>}
      {s.updated && !s.pageUpdated && <div class="line line-updated" role="status"><Icon n="alert" />The hub was updated: reload.
        <button type="button" class="btn-link" onClick={() => location.reload()}>Reload</button></div>}
      <Route s={s} store={store} />
    </main>
    {s.pop === 'keys' && <KeysList />}
    <NeedNotices s={s} store={store} />
    {s.notice && <div class={`toast toast-${s.notice.tone}`} role="status"><span class="toast-words"><Words text={s.notice.text} /></span>
      {s.notice.act && <button type="button" class="toast-act" data-act="notice" onClick={() => store.noticeAct()}>{s.notice.act.label}</button>}</div>}
  </div>;
}

/** The drawers of a window, the menu's under `large` and the comments' where a review has no room for them, but a phone's, whose views have ways of their own (ui/phone.tsx): one that opens
 *  takes the focus in, one that is closed gives it back to its button, and one that is no drawer any more, as the window
 *  grew, is closed. Where a place was chosen in the menu, the focus goes to the page's content. */
function useDrawers(s: State, store: Store, size: Size): void {
  const phone = size === 'compact';
  useLayoutEffect(() => {
    if ((s.drawer === 'side' && !under(size, 'large')) || (s.drawer === 'file' && !phone)) store.setDrawer('');
  }, [size, s.drawer]);
  const was = useRef({ drawer: s.drawer, route: s.route });
  useLayoutEffect(() => {
    const left = was.current;
    was.current = { drawer: s.drawer, route: s.route };
    if (phone || left.drawer === s.drawer) return;
    const at = document.activeElement, inside = (id: string) => !!at?.closest(`#${id}`);
    if (s.drawer) {
      if (inside(s.drawer)) return;                      // the box of a comment took it already
      const to = document.getElementById(s.drawer), shown = [...to?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), textarea') ?? []].filter((e) => e.getClientRects().length);
      (shown.find((e) => e.matches('textarea, [aria-current="true"]')) ?? shown[0])?.focus({ preventScroll: true });
      return;
    }
    if (at && at !== document.body && !inside(left.drawer)) return;      // it is somewhere else already
    if (left.route !== s.route) { document.getElementById('main')?.focus({ preventScroll: true }); return; }
    const button = document.querySelector<HTMLElement>(`[aria-controls="${left.drawer}"]:not(.side-edge)`);
    if (button?.getClientRects().length) button.focus({ preventScroll: true });
  }, [s.drawer]);
}

/** The settings panel under the gear: Notify, Theme, the Layout tried, Keys. Kept in this browser. In a phone's window it
 *  is the menu's last part (`inMenu`), without what the phone's page has not: the keys, and the tables' width, which there
 *  is the window's. */
function Settings({ s, store, inMenu = false }: { s: State; store: Store; inMenu?: boolean }) {
  return <div class={inMenu ? 'menu-settings' : 'pop'} id="settingsPop" role={inMenu ? 'group' : 'dialog'} aria-label="Settings">
    <AwayRow s={s} store={store} />
    <div class="pop-row">
      <Icon n="bell" />
      <span class="lbl" id="notifyLbl"><b>Notify</b>
        <span class="cap muted">{s.notifyBlocked ? 'This browser blocks notifications for this page.' : 'Tell me in this browser when something comes to wait for me'}</span></span>
      <button type="button" class="switch" role="switch" aria-checked={s.notify} aria-labelledby="notifyLbl" onClick={() => void store.setNotify(!s.notify)} />
    </div>
    <div class="pop-sep" />
    <div class="pop-row">
      <Icon n="sun" />
      <span class="lbl" id="themeLbl"><b>Theme</b></span>
      <div class="tabs tabs-sm" role="group" aria-labelledby="themeLbl">
        <button type="button" class="tab" aria-pressed={s.theme === 'light'} onClick={() => store.setTheme('light')}><Icon n="sun" />Light</button>
        <button type="button" class="tab" aria-pressed={s.theme === 'dark'} onClick={() => store.setTheme('dark')}><Icon n="moon" />Dark</button>
      </div>
    </div>
    <div class="pop-sep" />
    {!inMenu && <LayoutRow />}
    {!inMenu && <div class="pop-row">
      <Icon n="code" />
      <span class="lbl"><b>Keys</b><span class="cap muted">Review without the mouse</span></span>
      <button type="button" class="btn btn-ghost btn-sm" data-act="keys" aria-label="Keys: the list of every key" onClick={() => store.setPop('keys')}>Show <kbd>?</kbd></button>
    </div>}
  </div>;
}

/** The side menu's edge: dragged, it sets the menu's width by hand (kept in this browser); a double-click gives the
 *  menu back to the width its rows ask for. With the focus on it, ← and → move it and Enter gives it back. */
function SideEdge({ width, covered }: { width: SideWidth; covered: boolean }) {
  const [, redraw] = useState(0);
  useEffect(() => width.watch(() => redraw((n) => n + 1)), [width]);
  const step = (by: number) => { width.drag(width.now.side + by); width.keep(); };
  return <div class="side-edge" role="separator" aria-orientation="vertical" aria-controls="side" tabIndex={0} inert={covered}
    aria-label="The side menu's width" aria-valuemin={width.now.least} aria-valuemax={width.now.largest} aria-valuenow={width.now.side}
    title={width.byHand ? 'Drag (or ← →) to set the side menu\'s width; double-click (or Enter) to let it follow its names again' : 'Drag (or ← →) to set the side menu\'s width; it follows its names until you do'}
    data-hand={width.byHand ? '' : undefined}
    onPointerDown={(e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const edge = e.currentTarget, app = edge.closest<HTMLElement>('.app'), from = e.clientX, start = width.now.side;
      edge.setPointerCapture(e.pointerId);
      if (app) app.dataset.sizing = '';
      const move = (m: PointerEvent) => width.drag(start + (m.clientX - from) / rootZoom());
      const end = () => {
        edge.removeEventListener('pointermove', move);
        edge.removeEventListener('pointerup', end);
        edge.removeEventListener('pointercancel', end);
        if (app) delete app.dataset.sizing;
        if (width.byHand) width.keep();
      };
      edge.addEventListener('pointermove', move);
      edge.addEventListener('pointerup', end);
      edge.addEventListener('pointercancel', end);
    }}
    onDblClick={() => width.reset()}
    onKeyDown={(e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Enter') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Enter') width.reset();
      else step(e.key === 'ArrowLeft' ? -16 : 16);
    }} />;
}

/** The side menu: the inbox, the vault, the projects (each unfolds into its worktrees and its merged docs), the legend
 *  of the marks. */
function Side({ s, store, rows, waiting, unfolded, phone }: { s: State; store: Store; rows: number; waiting: Record<string, number>; unfolded: boolean; phone: boolean }) {
  const r = s.route, covered = !phone && s.drawer === 'margin';      // the comments' shade lies over it, so no key reaches it
  return <nav class="side" id="side" aria-label="Places" data-open={s.drawer === 'side' ? '' : undefined} inert={covered}
    onClick={phone ? (e) => { if ((e.target as Element).closest('a[href]')) store.setDrawer(''); } : undefined}>
    {phone && <PhoneHead title="Cortex" sub={CONN[s.conn]} icon="x" label="Close the menu" onBack={() => store.setDrawer('')} />}
    <a class="tree-item needs-link" href={href({ view: 'inbox' })} aria-current={r.view === 'inbox'}>
      <Icon n="inbox" /><span class="nm">Inbox</span>{rows ? <span class="need">{rows}</span> : null}</a>
    <a class="tree-item side-entry" data-entry="vault" href={href({ view: 'vault' })} aria-current={r.view === 'vault' ? 'true' : undefined}><Icon n="book" /><span class="nm">Vault</span></a>
    <a class="tree-item side-entry" data-entry="progress" href={href({ view: 'progress' })} aria-current={r.view === 'progress' ? 'true' : undefined}><Icon n="list" /><span class="nm">Progress</span></a>
    <ReadSide s={s} />
    <a class="tree-label eyebrow" href={href({ view: 'projects' })} aria-current={r.view === 'projects'}>Projects · {s.projects.length}</a>
    {s.projects.map((p) => <ProjectBranch key={p.id} p={p} need={waiting[p.id] ?? 0} s={s} store={store} />)}
    {unfolded && <TreeLegend />}
    {phone && <><h2 class="tree-label eyebrow">Settings</h2><Settings s={s} store={store} inMenu /></>}
  </nav>;
}

function Route({ s, store }: { s: State; store: Store }) {
  const r = s.route;
  switch (r.view) {
    case 'inbox': return <InboxView s={s} store={store} />;
    case 'projects': return <ProjectsView s={s} store={store} />;
    case 'project': return <ProjectView project={r.project} s={s} store={store} />;
    case 'worktree': return <WorktreeView project={r.project} worktree={r.worktree} s={s} store={store} />;
    case 'item': return <ReviewView project={r.project} item={r.item} s={s} store={store} {...(r.lines ? { lines: r.lines } : {})} />;
    case 'grid': return <GridView project={r.project} worktree={r.worktree} folder={r.folder} s={s} store={store} />;
    case 'question': return <QuestionView id={r.id} s={s} store={store} />;
    case 'vault': return <VaultView path={r.path ?? ''} s={s} store={store} />;
    case 'progress': return <ProgressView project={r.project} page={r.page} s={s} store={store} />;
    case 'entry': return <ReadEntry route={r} s={s} store={store} />;
  }
}

function QuestionView({ id, s, store }: { id: number; s: State; store: Store }) {
  const e = s.inbox.find((x) => x.type === 'question' && x.question.id === id);
  const back = <button type="button" class="btn btn-ghost btn-sm" onClick={() => store.goBack()}><Icon n="back" />Back</button>;
  return <section class="view" aria-label="Question">
    <div class="titlerow">{back}<div class="crumb"><b>Question {id}</b></div></div>
    <div class="scroll">
      {e && e.type === 'question' ? <div class="list"><QuestionCard q={e.question} s={s} store={store} /></div>
        : s.listed ? <Empty icon="check" title="Answered already" text="This question no longer waits: it was answered, or its worktree is gone." /> : null}
    </div>
  </section>;
}
