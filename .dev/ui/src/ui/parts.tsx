// Small pieces the views share.
import type { ComponentChildren } from 'preact';
import { formatRoute, type Route } from '../route.ts';
import { joints, turns } from '../text.ts';
import type { Kind } from '../types.ts';
import { Icon, type IconName } from './icons.tsx';

export const href = (r: Route): string => formatRoute(r);

export function Empty({ icon, title, text, children }: { icon: IconName; title: string; text: string; children?: ComponentChildren }) {
  return <div class="empty"><div class="empty-box">
    <div class="glyph"><Icon n={icon} /></div><h1>{title}</h1><p class="muted">{text}</p>{children}
  </div></div>;
}

/** A name shown whole (a file's, a folder's, a worktree's, a project's): a long one wraps at its joints (src/text.ts),
 *  each marked `<wbr>`; the text is the name, unchanged. */
export function Name({ text }: { text: string }) {
  return <>{joints(text).map((p, i) => (i ? <><wbr />{p}</> : p))}</>;
}

const KIND_ICON: Record<Kind, IconName> = { markdown: 'doc', latex: 'doc', pdf: 'pdf', outer: 'eye', code: 'code', image: 'image', text: 'text' };
const KIND_NAME: Record<Kind, string> = { markdown: 'Markdown', latex: 'LaTeX', pdf: 'PDF', outer: 'Outer', code: 'Code', image: 'Picture', text: 'Text' };

export const kindName = (k: Kind): string => KIND_NAME[k] ?? k;

export function KindIcon({ kind }: { kind: Kind }) {
  return <span class="kind-icon" data-kind={kind} title={kindName(kind)}><Icon n={KIND_ICON[kind] ?? 'doc'} /></span>;
}

/** The official VS Code icon, shipped with the page (assets/vscode.svg). */
export function VsCodeIcon() {
  return <img class="vscode-icon" src="assets/vscode.svg" alt="" width={18} height={18} />;
}

export const STATE_NAME = { needs_review: 'Needs review', commented: 'Commented', approved: 'Approved', evidence: 'Evidence', standing: 'Open for comments' } as const;

export function StatePill({ state }: { state: keyof typeof STATE_NAME }) {
  return <span class="pill state" data-state={state}>{STATE_NAME[state]}</span>;
}

/** A question asked in place: its words, then the two buttons. */
export function Confirm({ text, yes, no, busy, onYes, onNo, danger }: { text: string; yes: string; no: string; busy?: boolean; danger?: boolean; onYes: () => void; onNo: () => void }) {
  return <div class="confirm" role="alertdialog" aria-label={yes}>
    <p class="confirm-text">{text}</p>
    <div class="confirm-foot">
      <button class={`btn btn-sm ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy} onClick={onYes}>{yes}</button>
      <button class="btn btn-sm btn-ghost" disabled={busy} onClick={onNo}>{no}</button>
    </div>
  </div>;
}

/** An agent's words set as text, each direction control in them drawn as its mark (`[RLO]`) that turns nothing. */
export function Words({ text }: { text: string }) {
  const parts = turns(text);
  if (parts.length === 1 && typeof parts[0] === 'string') return <>{parts[0]}</>;
  return <>{parts.map((p, i) => (typeof p === 'string' ? p : <span key={i} class="bidi" data-bidi={p.short} title={p.name}>{p.char}</span>))}</>;
}
