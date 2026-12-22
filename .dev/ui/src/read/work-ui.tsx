// Small pieces the Console and Candidates share: an agent's link drawn only where the page may (worker-links.ts), a
// tick box that takes a range with Shift, a confirmation in place, a long text shown by its first lines, the controls
// of the focused row walked with F2, whether the focus is where master types, and a view that is drawn again only when
// what it is given changed.
import { Component, type ComponentChildren, type ComponentType } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { compositionKey } from '../keys.ts';
import { focusHandoff } from './focus.ts';
import { workerLink } from './worker-links.ts';

/** A link an agent gave: a link where the page may draw one, else its words with the address beside them. `row`: a
 *  control of a list row, reached with F2 and not with Tab. */
export function WorkLink({ href, children, row = false }: { href: string; children: ComponentChildren; row?: boolean }) {
  const link = workerLink(href, typeof children === 'string' ? children : undefined);
  if (!link.href) return <>{children}{link.address && <span class="work-link-address"> ({link.address})</span>}</>;
  return <a href={link.href} title={link.title} class={link.external ? 'ext' : 'in'} target={link.external ? '_blank' : undefined} rel={link.external ? 'noopener noreferrer' : undefined}
    tabIndex={row ? -1 : undefined} data-row-control={row ? '' : undefined}>{children}</a>;
}

/** A tick box. `onTick(checked, range, control)`: `range` when Shift was held (a click or Shift+Space). `row`: a control
 *  of a list row; a click keeps the focus on the row. */
export function TickBox({ label, checked, mixed, disabled, row, onTick }: {
  label: string; checked: boolean; mixed?: boolean; disabled?: boolean; row?: boolean;
  onTick(checked: boolean, range: boolean, control: HTMLElement): void;
}) {
  const focusRow = (element: HTMLElement) => {
    if (row) element.closest<HTMLElement>('[data-read-row]')?.focus({ preventScroll: true });
  };
  return <label class="work-tick" title={label} onClick={(e) => {
    if (disabled || !e.shiftKey || e.target !== e.currentTarget) return;
    e.preventDefault(); onTick(!checked, true, e.currentTarget); focusRow(e.currentTarget);
  }}><input type="checkbox" aria-label={label} checked={checked} disabled={disabled} data-row-control={row ? '' : undefined}
    ref={(el) => { if (el) el.indeterminate = !!mixed; }} tabIndex={row ? -1 : undefined}
    onClick={(e) => {
      onTick(e.currentTarget.checked, e.shiftKey, e.currentTarget);
      if (e.detail) focusRow(e.currentTarget);
    }}
    onKeyDown={(e) => {
      if (e.code !== 'Space' || !e.shiftKey || compositionKey(e)) return;
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) onTick(!checked, true, e.currentTarget);
    }} /></label>;
}

/** An action asked again in place before it is taken: its button, then its words with Confirm and Cancel. `run` answers
 *  whether it was taken; Esc or Cancel closes the confirmation. */
export function WorkConfirm({ action, words, busy, run }: { action: string; words: string; busy: boolean; run(): Promise<boolean> }) {
  const [open, show] = useState(false);
  const opener = useRef<HTMLButtonElement>(null), confirm = useRef<HTMLButtonElement>(null);
  const cancel = () => {
    const handoff = focusHandoff(confirm.current?.closest<HTMLElement>('.read-confirm'), () => opener.current);
    show(false);
    requestAnimationFrame(() => handoff());
  };
  useLayoutEffect(() => { if (open) confirm.current?.focus({ preventScroll: true }); }, [open]);
  return <div class="work-confirm">
    <button ref={opener} type="button" class="btn btn-secondary btn-sm" aria-expanded={open} disabled={busy}
      tabIndex={-1} data-row-control="" data-action={action} onClick={() => show(true)}>{action}</button>
    {open && <div class="read-confirm" role="group" aria-label={`Confirm ${action.toLowerCase()}`} onKeyDown={(e) => {
      if (e.key !== 'Escape' || busy || compositionKey(e)) return;
      e.preventDefault(); e.stopPropagation(); cancel();
    }}>
      <p>{words}</p>
      <div class="work-actions"><button ref={confirm} type="button" class="btn btn-secondary btn-sm" disabled={busy} onClick={() => void run().then((ok) => {
        if (ok) show(false); else requestAnimationFrame(() => confirm.current?.focus({ preventScroll: true }));
      })}>Confirm {action.toLowerCase()}</button>
        <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={cancel}>Cancel</button></div>
    </div>}
  </div>;
}

let clamped: ResizeObserver | undefined;

/** A long text by its first two lines, with "more" when it holds more. */
export function WorkExcerpt({ text, row = false }: { text: string; row?: boolean }) {
  const [open, show] = useState(false);
  const block = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = block.current;
    if (!el || typeof ResizeObserver === 'undefined' || open) return;
    clamped ??= new ResizeObserver((entries) => {
      for (const { target } of entries) target.toggleAttribute('data-clipped', target.scrollHeight > target.clientHeight + 1);
    });
    clamped.observe(el);
    return () => clamped?.unobserve(el);
  }, [open, text]);
  return <div class="work-excerpt" data-expanded={open ? '' : undefined}>
    <p ref={block}>{text}</p>
    <button type="button" class="btn-link" aria-expanded={open} tabIndex={row ? -1 : undefined} data-row-control={row ? '' : undefined}
      onClick={() => show(!open)}>{open ? 'less' : 'more'}</button>
  </div>;
}

/** F2 and Shift+F2: the next or the previous control of the focused row (`[data-row-control]`), around its ends. True
 *  when a control took the focus. */
export function rowControls(key: string, shift: boolean, target: Element | null, row: HTMLElement | null, preventScroll = false): boolean {
  if (!row || key !== 'F2') return false;
  const controls = [...row.querySelectorAll<HTMLElement>('[data-row-control]')].filter((el) =>
    !el.matches(':disabled') && el.getClientRects().length && el.closest('[data-read-row]') === row);
  if (!controls.length) return false;
  const current = controls.indexOf(target as HTMLElement);
  const next = current < 0 ? (shift ? controls.length - 1 : 0) : (current + (shift ? controls.length - 1 : 1)) % controls.length;
  controls[next]?.focus({ preventScroll });
  return true;
}

/** Whether the focus is where master types words (a text box, an open select): the list's letters are the box's there. */
export function fieldEditing(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return !!target.closest('textarea, input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=reset])')
    || (target instanceof HTMLElement && target.isContentEditable)
    || target instanceof HTMLSelectElement;
}

/** A view drawn again only when one of the things it is given is another (compared one by one, by identity): a list
 *  of a thousand rows then draws the rows that changed. */
export function memo<P extends object>(View: ComponentType<P>): ComponentType<P> {
  return class Memo extends Component<P> {
    override shouldComponentUpdate(next: Readonly<P>): boolean {
      const now = this.props as Record<string, unknown>, then = next as Record<string, unknown>;
      const keys = Object.keys(then);
      return keys.length !== Object.keys(now).length || keys.some((key) => now[key] !== then[key]);
    }
    override render() { return <View {...this.props} />; }
  };
}
