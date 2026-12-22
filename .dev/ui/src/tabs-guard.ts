// A guard against too many tabs of the page in one browser (66). A browser holds at most six
// connections to one address, and each tab's stream takes one for as long as it stands: a seventh
// tab cannot connect. Tabs tell each other over a BroadcastChannel when each was last shown; a tab
// hidden for two minutes, with three or more open tabs shown after it, pauses its stream, and reads
// everything again when it is shown. Ported from the old page's hub-tabs.ts.

/** How long a tab is hidden before its stream may pause. */
export const HIDDEN_STREAM_MS = 120_000;
const ROLL_MS = 15_000;

export interface TabPresence { id: string; shown: number; round: number }
export type TabMessage = { kind: 'hello' | 'roll' | 'here'; id: string; shown: number } | { kind: 'goodbye'; id: string };

export function hearTab(peers: ReadonlyMap<string, TabPresence>, message: TabMessage, own: string, round: number) {
  if (message.id === own) return peers;
  const next = new Map(peers);
  if (message.kind === 'goodbye') next.delete(message.id);
  else next.set(message.id, { id: message.id, shown: Math.max(message.shown, peers.get(message.id)?.shown ?? 0), round });
  return next;
}

export function tabsAtRoll(peers: ReadonlyMap<string, TabPresence>, round: number) {
  return new Map([...peers].filter(([, tab]) => round - tab.round <= 2));
}

export function pausesStream(own: TabPresence, peers: ReadonlyMap<string, TabPresence>, hidden: number | null, now: number): boolean {
  if (hidden === null || now - hidden < HIDDEN_STREAM_MS || peers.size < 3) return false;
  const ahead = [...peers.values()].filter(tab => tab.shown > own.shown || (tab.shown === own.shown && tab.id < own.id));
  return ahead.length >= 3;
}

/** Each tab owns its stream; the channel tells only which tabs are open and when each was last shown. `update` gets how
 *  many other tabs are open and whether this one pauses its stream. Answers how to stop. */
export function watchTabs(name: string, update: (others: number, pause: boolean) => void): (() => void) | undefined {
  if (typeof window.BroadcastChannel !== 'function') return;
  let channel: BroadcastChannel | undefined;
  let peers: ReadonlyMap<string, TabPresence> = new Map();
  let hidden: number | null = document.hidden ? Date.now() : null;
  const own = { id: crypto.getRandomValues(new Uint32Array(4)).join('-'), shown: hidden === null ? Date.now() : 0, round: 0 };
  let roll = 0, grace = 0;
  const announce = (kind: TabMessage['kind']) => channel?.postMessage({ kind, id: own.id, shown: own.shown });
  const check = () => update(peers.size, pausesStream(own, peers, hidden, Date.now()));
  const visibility = () => {
    if (document.hidden) {
      if (hidden === null) {
        hidden = Date.now();
        grace = window.setTimeout(check, HIDDEN_STREAM_MS);
      }
    } else {
      hidden = null;
      own.shown = Date.now();
      window.clearTimeout(grace);
      announce('here');
    }
    check();
  };
  const leave = () => {
    announce('goodbye');
    channel?.close();
    channel = undefined;
    peers = new Map();
    window.clearInterval(roll);
    window.clearTimeout(grace);
  };
  const join = () => {
    if (channel) return;
    try { channel = new window.BroadcastChannel(name); } catch { return; }
    channel.onmessage = ({ data }: MessageEvent<Partial<TabMessage>>) => {
      if (!data || typeof data.id !== 'string') return;
      if (data.kind !== 'goodbye' && (!(data.kind === 'hello' || data.kind === 'roll' || data.kind === 'here') || !('shown' in data) || typeof data.shown !== 'number')) return;
      peers = hearTab(peers, data as TabMessage, own.id, own.round);
      if (data.kind === 'hello' || data.kind === 'roll') announce('here');
      check();
    };
    if (document.hidden) {
      hidden = Date.now();
      grace = window.setTimeout(check, HIDDEN_STREAM_MS);
    } else visibility();
    announce('hello');
    roll = window.setInterval(() => {
      peers = tabsAtRoll(peers, ++own.round);
      announce('roll');
      check();
    }, ROLL_MS);
  };
  join();
  if (!channel) return;
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', join);
  return () => {
    leave();
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pagehide', leave);
    window.removeEventListener('pageshow', join);
  };
}
