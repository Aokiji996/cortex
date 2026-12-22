// An outer thing: it lies outside the hub (an HTML page, a running program, a UI). Master opens it
// the way the agent said, comes back, and comments on or approves the whole thing here. A web
// address is a link that opens in a new tab; anything else is a command or a path, shown as text
// with Copy.
import { useState } from 'preact/hooks';
import { Icon } from '../icons.tsx';

export function OuterView({ name, open }: { name: string; open: string }) {
  const [copied, setCopied] = useState('');
  const web = /^https?:\/\//i.test(open);
  const copy = async () => {
    try { await navigator.clipboard.writeText(open); setCopied('Copied.'); } catch { setCopied('Select the text and copy it.'); }
  };
  return <article class="doc outer" data-open={web ? 'link' : 'command'}>
    <h1 class="outer-name">{name}</h1>
    <p class="muted">This lies outside the hub. Open it, look at it, and come back here.</p>
    {web
      ? <p><a class="btn btn-secondary outer-link" href={open} target="_blank" rel="noopener noreferrer"><Icon n="arrow" />Open {open}</a></p>
      : <div class="outer-cmd"><code class="cmd">{open}</code>
        <div class="outer-copy"><button type="button" class="btn btn-secondary btn-sm" onClick={() => void copy()}>Copy</button>{copied && <span class="cap muted">{copied}</span>}</div></div>}
    <p class="cap muted">Comment or approve the whole thing.</p>
  </article>;
}
