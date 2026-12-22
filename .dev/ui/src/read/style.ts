// The Read views' stylesheet (read/views.css), carried in their part as text and set on the page once, when the first
// of them is drawn: the page's own stylesheet never holds it, so Develop and Write load nothing of the Read views. The
// page's policy lets a style element through (`style-src 'unsafe-inline'`).
import css from './views.css' with { type: 'text' };

/** Sets the Read views' stylesheet on the page, once. */
export function readStyle(): void {
  if (typeof document === 'undefined' || document.getElementById('read-views-style')) return;
  const el = document.createElement('style');
  el.id = 'read-views-style';
  el.textContent = css;
  document.head.append(el);
}
