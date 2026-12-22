// A phone's window in the tests, and a finger on it as Orca's browser brings it to the page. On master's phone that
// browser shows a tab of the desktop at the phone's size and sends it each tap: it looks from the point outwards for
// the nearest thing that is pressed (a link, a control, or whatever has the hand as its pointer), gives it the focus and
// calls its own click(), with no press before it and no place; where there is none near, it is the mouse that clicks at
// the point. So a part of the page that waits for a press held, a drag or a hover fails here, as it would there.
import type { Page } from 'playwright-core';
import { withPage, type Hub, type Opened } from './harness.ts';

export const PHONE = { width: 390, height: 664 };
/** The same phone on its side. */
export const ON_ITS_SIDE = { width: 844, height: 340 };

/** A test in a phone's window. */
export const onPhone = (hub: Hub, at: string, run: (o: Opened) => Promise<void>, size = PHONE): Promise<void> =>
  withPage(hub, [at, size] as const, (o) => { o.page.setDefaultTimeout(8000); return run(o); });

/** A tap at a point of the window: 'control' when something pressed was near, 'text' when the mouse clicked there. */
export async function tapAt(page: Page, x: number, y: number): Promise<'control' | 'text'> {
  const pressed = await page.evaluate(([px, py]) => {
    const PRESSED = 'a[href], button, input, textarea, select, summary, label, [role=button], [role=link], [role=menuitem], [role=tab], [role=checkbox], [role=radio], [role=switch], [onclick], [tabindex]:not([tabindex="-1"])';
    const near = (cx: number, cy: number) => {
      for (let e = document.elementFromPoint(cx, cy); e; e = e.parentElement) if (e.matches(PRESSED) || getComputedStyle(e).cursor === 'pointer') return e as HTMLElement;
      return null;
    };
    let to = near(px!, py!);
    for (const r of [8, 15, 22, 29]) for (let a = 0; !to && a < 8; a++) to = near(px! + r * Math.cos(a * Math.PI / 4), py! + r * Math.sin(a * Math.PI / 4));
    if (!to || typeof to.click !== 'function') return false;
    to.focus({ preventScroll: true });
    to.click();
    return true;
  }, [x, y]);
  if (!pressed) await page.mouse.click(x, y);
  return pressed ? 'control' : 'text';
}

/** A tap in the middle of the first element a selector names that is shown, brought into sight first, as master scrolls to it. */
export async function tap(page: Page, sel: string): Promise<'control' | 'text'> {
  const at = page.locator(sel).filter({ visible: true }).first();
  await at.scrollIntoViewIfNeeded();
  await at.evaluate((e) => {                             // under a head that stays above what scrolls: scrolled on
    const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!t || !(e.contains(t) || t.contains(e))) e.scrollIntoView({ block: 'center' });
  });
  const b = (await at.boundingBox())!;
  return tapAt(page, b.x + b.width / 2, b.y + b.height / 2);
}

/** Types into the comment's box once it has the focus, as the phone's keys do. */
export async function write(page: Page, text: string): Promise<void> {
  await page.waitForFunction(() => document.activeElement?.matches('.composer textarea'));
  await page.keyboard.insertText(text);
}

/** A tap on a word of a text: `word` is the first place it stands inside `within`. */
export async function tapWord(page: Page, within: string, word: string): Promise<'control' | 'text'> {
  const at = await page.locator(within).first().evaluate((root, w) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = (n as Text).data.indexOf(w);
      if (i < 0) continue;
      n.parentElement!.scrollIntoView({ block: 'center' });
      const r = document.createRange();
      r.setStart(n, i); r.setEnd(n, i + w.length);
      const b = r.getClientRects()[0]!;
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }
    return null;
  }, word);
  if (!at) throw new Error(`no "${word}" in ${within}`);
  return tapAt(page, at.x, at.y);
}

/** What of the window a finger cannot press well: each control in sight whose reach from its middle (its own box, or the
 *  row or the label that does the same) is under 44 px on a side, 1 px allowed for rounding. Links among the words of a
 *  text are left out, as the rule for the size of targets has it (WCAG 2.5.8). */
export const tooSmall = (page: Page): Promise<string[]> => page.evaluate(() => {
  const W = innerWidth, H = innerHeight;
  const out: string[] = [];
  for (const e of document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [role=switch]')) {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || r.top < 4 || r.bottom > H - 4 || getComputedStyle(e).visibility === 'hidden' || (e as HTMLButtonElement).disabled) continue;
    if (e.matches('a') && e.closest('.doc-body, p, blockquote')) continue;
    const own = e.closest('.row, label, .tree-item') ?? e, x = Math.min(Math.max((r.left + r.right) / 2, 1), W - 2), y = (r.top + r.bottom) / 2;
    const hit = (a: number, b: number) => { const t = document.elementFromPoint(a, b); return !!t && (e.contains(t) || own.contains(t)); };
    if (!hit(x, y)) continue;                              // under something else, or cut off by what scrolls
    const go = (dx: number, dy: number) => { let n = 0; while (n < 30 && hit(x + dx * n, y + dy * n)) n++; return n; };
    const w = Math.max(r.width, go(-1, 0) + go(1, 0) - 1), h = Math.max(r.height, go(0, -1) + go(0, 1) - 1);
    if (w < 43 || h < 43) out.push(`${(e.getAttribute('aria-label') || e.textContent || e.className).trim().slice(0, 40)} ${Math.round(w)}x${Math.round(h)}`);
  }
  return out;
});
