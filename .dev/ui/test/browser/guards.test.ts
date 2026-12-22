// Nothing from a file or an agent's words runs in the page. The guards in the way of a doc's text
// (the markdown rules, the allow-list, the content security policy) are tested here: the policy on
// its own, the allow-list on its own, and the places where text reaches the page without the
// markdown rules (a text shown as it is, a diagram's labels, a question's words with formulas).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { build } from 'esbuild';
import { closeChrome, doc, flat, Hub, itemAt, withPage, type StandIn } from '../harness.ts';

let h: Hub, cc: StandIn;
const HOSTILE = '<img src=x onerror="window.__pwned=1"><b id="pwn-b">bold</b><script>window.__pwned=2</script><a id="pwn-a" href="javascript:window.__pwned=3">go</a>';
const G = doc('guard', 'changes/guard/g.md'), MARKUP = doc('guard', 'changes/guard/notes/markup.txt'), GONE = doc('guard', 'changes/guard/notes/gone.txt'), DIAGRAM = doc('guard', 'changes/guard/diagram.md');
const MARKUP_TEXT = `first line\n${HOSTILE}\nlast line\n`;
const at = (item: string) => itemAt('demo', item);
const pwned = (o: { page: import('playwright-core').Page }) => o.page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned ?? null);

before(async () => {
  h = await Hub.start();
  h.project('demo');
  h.write('demo', G, '# Guards\n\nText.\n');
  h.write('demo', MARKUP, MARKUP_TEXT);
  h.write('demo', GONE, `keep\n${HOSTILE}\nchange <b>this</b> line\nend\n`);
  h.write('demo', DIAGRAM, '# D\n\n```mermaid\ngraph LR\n  A["<img src=x onerror=window.__pwned=4>"] --> B["<b>bold</b>"]\n```\n');
  cc = await h.agent('demo', 'guard', 'cc');
  for (const item of [G, MARKUP, GONE, DIAGRAM]) await cc.review(item);
  await h.http('POST', '/v1/projects/demo/approve', { item: GONE, hash: await h.hash('demo', GONE) });
  h.write('demo', GONE, 'keep\nchange <i>that</i> line\nend\n');
  await cc.review(GONE);
  await cc.ask({ question: 'Is $\\delta_1 < 1.25$ the bound? <img src=x onerror="window.__pwned=5">', options: [{ label: 'Yes $a^2$', detail: '<b id="pwn-q">no markup</b>' }, { label: 'No', detail: 'Another bound.' }] });
});
after(async () => { await closeChrome(); await h.stop(); });

test('the page carries a content security policy that stops an inline script, a load from elsewhere and a request to elsewhere', () => withPage(h, [at(G)] as const, async (o) => {
  const page = o.page;
  await page.locator('.review .doc-body h1').waitFor();
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  for (const part of ["default-src 'none'", "script-src 'self'", "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"]) assert.ok(policy?.includes(part), `the policy says ${part}`);
  assert.doesNotMatch(policy ?? '', /script-src[^;]*('unsafe-inline'|'unsafe-eval'|\*|https?:)/);
  const failed: string[] = [];
  page.on('requestfailed', (r) => failed.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
  const seen = await page.evaluate(async () => {
    const stopped: string[] = [];
    document.addEventListener('securitypolicyviolation', (ev) => stopped.push(ev.effectiveDirective));
    const s = document.createElement('script');
    s.textContent = 'window.__pwned = 6';
    document.body.appendChild(s);
    const d = document.createElement('div');
    d.innerHTML = '<img src="https://elsewhere.invalid/x.png">';
    document.body.appendChild(d);
    await fetch('https://elsewhere.invalid/data').catch(() => {});
    await new Promise((r) => setTimeout(r, 300));
    d.remove(); s.remove();
    return { stopped: [...new Set(stopped)].sort(), pwned: (window as unknown as { __pwned?: number }).__pwned ?? null };
  });
  assert.equal(seen.pwned, null, 'nothing ran');
  for (const d of ['script-src-elem', 'img-src', 'connect-src']) assert.ok(seen.stopped.includes(d), `${d} was stopped: ${seen.stopped.join(', ')}`);
  const tried = o.trouble.filter((t) => t.startsWith('request outside the hub: ')).map((t) => t.slice('request outside the hub: '.length));
  for (const url of tried) assert.ok(failed.some((f) => f.startsWith(`${url} `) && / csp$/i.test(f)), `${url} was stopped by the policy before it left: ${failed.join(' ; ')}`);
  const other = o.trouble.filter((t) => !/Content Security Policy/.test(t) && !t.startsWith('request outside the hub: https://elsewhere.invalid/'));
  assert.deepEqual(other, [], 'the browser reported the refusals and nothing else');
  o.trouble.length = 0;
}));

test('the allow-list on its own: markup the renderer never makes is cut down to what a doc may hold', () => withPage(h, [at(G)] as const, async (o) => {
  const out = await build({ entryPoints: [join(import.meta.dirname, '../../src/sanitize.ts')], bundle: true, format: 'iife', globalName: 'Guard', write: false, logLevel: 'silent' });
  const blank = await o.page.context().newPage();                   // a bare page: only the allow-list is at work here
  try {
    await blank.goto('about:blank');
    await blank.addScriptTag({ content: out.outputFiles[0]!.text });
    const base = `${h.url}/v1/projects/demo/asset?item=${encodeURIComponent(G)}&path=`;      // where the page reads the pictures of this doc
    const clean = (html: string) => blank.evaluate(([h, b]) => (window as unknown as { Guard: { sanitize(h: string, b: string): string } }).Guard.sanitize(h, b), [html, base] as const);
    const hostile = await clean('<p onclick="x()">kept <script>window.__pwned=7</script><iframe src="https://e.invalid"></iframe><object data="x"></object>'
      + '<img src=x onerror="y()"><img src="https://e.invalid/x.png"><a href="javascript:z()">a</a><a href="data:text/html,x">b</a>'
      + '<span style="position:fixed;inset:0">c</span><form action="https://e.invalid"><input name="q"></form><b id="top">d</b></p>');
    assert.doesNotMatch(hostile, /script|iframe|object|onerror|onclick|javascript:|data:text|e\.invalid|position|<form|<input|<img/i);
    assert.match(hostile, /^<p>kept <a>a<\/a><a>b<\/a><span>c<\/span><\/p>d/, 'the words stay, as text, without where they led or how they were placed');
    const fine = await clean(`<p data-l="3-4" style="text-align:right">x <img src="${base}chart.png" alt="chart"> <a href="#/p/demo">in</a> <a href="https://example.org/">out</a></p>`
      + '<div class="doc-diagram" data-diagram=""><pre data-diagram-source="" data-lang="mermaid"><code>graph LR</code></pre></div>');
    assert.match(fine, /data-l="3-4"/);
    assert.match(fine, /style="text-align:right"/);
    assert.match(fine, new RegExp(`<img src="${base.replace(/[.?]/g, '\\$&').replace('&', '&amp;')}chart\\.png" alt="chart">`), 'a picture of the doc from the asset request stays');
    assert.match(fine, /href="#\/p\/demo"/);
    assert.match(fine, /href="https:\/\/example\.org\/" target="_blank" rel="noopener noreferrer"/);
    assert.match(fine, /<div class="doc-diagram" data-diagram=""><pre data-diagram-source="" data-lang="mermaid">/, 'a diagram block keeps its marks');
    assert.doesNotMatch(await clean('<p data-l="1-2&quot; onmouseover=&quot;x" data-other="1" data-diagram="x">y</p>'), /data-l|data-other|onmouseover|data-diagram/);
    assert.equal(await clean('<span class="math" data-math="x" onclick="z()">c<img src=x onerror="w()"></span>'), '<span class="math">c</span>');
    assert.equal(await clean('<mark class="hl-red" style="text-align:left" title="x" onclick="y()">red</mark>'
      + '<mark class="hl-blue hl-yellow">words</mark><mark class="hl">another mark</mark>'),
      '<mark class="hl-red">red</mark><mark>words</mark><mark>another mark</mark>');
    assert.equal(await clean('<details open onclick="x()"><summary>More</summary><p open>Body</p></details>'),
      '<details open=""><summary>More</summary><p>Body</p></details>');
    const zotero = await clean('<a href="zotero://open-pdf/library/items/PDFKEY12?page=3&amp;annotation=ANNKEY34" target="_blank" class="zotero">f</a>'
      + '<a href="zotero://select/library/items/ABCD2345">i</a><a href="zotero://open-pdf/library/items/PDFKEY12?page=1&amp;x=javascript:y()">g</a><a href="zotero://debug">h</a>');
    assert.match(zotero, /^<a href="zotero:\/\/open-pdf\/library\/items\/PDFKEY12\?page=3&amp;annotation=ANNKEY34" class="zotero">f<\/a><a href="zotero:\/\/select\/library\/items\/ABCD2345">i<\/a><a>g<\/a><a>h<\/a>$/,
      'a page of a PDF or an item in Zotero keeps its address and opens in place; any other zotero address is none');
  } finally { await blank.close(); }
}));

test('a text shown as it is: markup written in it never becomes part of the page', () => withPage(h, [at(MARKUP)] as const, async (o) => {
  const page = o.page, pre = page.locator('.review pre.plain');
  await pre.waitFor();
  assert.equal(await pre.textContent(), MARKUP_TEXT, 'every character of the file, as text');
  assert.equal(await pre.locator('*:not(mark)').count(), 0, 'no element came out of the file');
  assert.equal(await page.locator('#pwn-b, #pwn-a').count(), 0);
  assert.equal(await pwned(o), null);
}));

test('a text with markup in a removed and a changed line, drawn in place: every line is text', () => withPage(h, [at(GONE)] as const, async (o) => {
  const page = o.page;
  await page.locator('.diffbox[data-state="changed"]').waitFor();
  assert.ok((await page.locator('.rv-doc del.df-x').count()) >= 1);
  assert.equal(await page.locator('.rv-doc pre.plain').evaluate((el) => [...el.querySelectorAll('ins, del')].some((x) => x.children.length > 0)), false, 'no element inside a mark');
  assert.equal(await page.locator('.rv-doc pre.plain').evaluate((el) => [...el.querySelectorAll('*')].every((x) => /^(INS|DEL|MARK)$/.test(x.tagName))), true, 'nothing but the marks');
  assert.match(await page.locator('.rv-doc pre.plain').textContent() ?? '', /<script>window\.__pwned=2<\/script>/);
  await page.waitForTimeout(200);
  assert.equal(await pwned(o), null);
}));

test('a diagram\'s labels are text: what pele draws is cleaned before it enters the doc', () => withPage(h, [at(DIAGRAM)] as const, async (o) => {
  const page = o.page;
  await page.locator('.doc-diagram-view svg').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.doc-diagram-view img, .doc-diagram-view script, .doc-diagram-view foreignObject').count(), 0);
  assert.equal(await pwned(o), null);
}));

test('a question\'s words: formulas drawn, markup shown as text', () => withPage(h, [] as const, async (o) => {
  const page = o.page;
  await page.locator('.row-q button.row').click();
  const card = page.locator('.qcard');
  await card.locator('.qcard-text .katex').waitFor();
  assert.match(flat(await card.locator('.qcard-text').textContent()), /<img src=x onerror="window\.__pwned=5">/);
  await card.locator('.opt b .katex').waitFor();
  assert.equal(await card.locator('img, #pwn-q').count(), 0);
  assert.equal(await pwned(o), null);
}));
