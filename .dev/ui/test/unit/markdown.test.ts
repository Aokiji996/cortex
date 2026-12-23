// A doc's text as safe markup: markup as text, links that run nothing, a link to an item in review,
// pictures from the hub's asset request, formulas, a mermaid fence, the lines of each block, the
// properties block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { embedPaths, isPicture, mathText, NEST, renderDoc, renderMarkdown, resolvePath, splitFrontmatter, type DocContext } from '../../src/markdown.ts';
import { beside, docName } from '../../src/names.ts';

/** A doc of the worktree `add-head` as its review draws it (src/ui/review.tsx): by its path in the `openspec` folder,
 *  beside the files of that folder, with the page's names (src/names.ts) in the addresses. */
const ctx = (path = 'eval.md', files = ['eval.md', 'findings/a.md', 'paper/main.tex']): DocContext => {
  const item = docName('add-head', path);
  return {
    path, files: new Set(files),
    assetUrl: (w) => `/v1/projects/atlas/asset?item=${encodeURIComponent(item)}&path=${encodeURIComponent(w)}`,
    routeTo: (p) => `#/p/atlas/i/${encodeURIComponent(beside(item, p))}`,
  };
};
const html = (src: string, c = ctx()) => renderMarkdown(src, c).html;

test('markup written in a doc is shown as text and never becomes part of the page', () => {
  const out = html('Hello <script>alert(1)</script> <img src=x onerror=alert(2)> <iframe src="https://example.org"></iframe>\n\n<div onclick="x()">raw</div>\n');
  assert.doesNotMatch(out, /<script|<iframe|<img|<div onclick/i);
  assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('a link that would run something is not a link', () => {
  const out = html('[a](javascript:alert(1)) [b](vbscript:x) [c](data:text/html,<script>1</script>) [d](file:///etc/passwd) [e](vscode://x/y)');
  assert.doesNotMatch(out, /href="(javascript|vbscript|data|file|vscode):/i);
});

test('a link to an item in review opens its review; a link out opens a new tab; a link to anything else is marked', () => {
  const out = html('[finding](findings/a.md) [site](https://example.org/x) [gone](findings/zzz.md) [up](../../secret.md)');
  assert.match(out, /<a href="#\/p\/atlas\/i\/add-head%3Aopenspec%2Ffindings%2Fa\.md" class="in">finding<\/a>/);
  assert.match(out, /<a href="https:\/\/example\.org\/x" class="ext" target="_blank" rel="noopener noreferrer">site<\/a>/);
  assert.match(out, /<a class="dead" title="Not an item in review: findings\/zzz\.md">gone<\/a>/);
  assert.match(out, /<a class="dead" title="Not an item in review: \.\.\/\.\.\/secret\.md">up<\/a>/);
});

test('a page of a PDF or an item in Zotero, as a paper\'s note cites them, opens in Zotero; any other zotero address is no link', () => {
  const out = html('[Fig. 1](zotero://open-pdf/library/items/PDFKEY12?page=4) [pdf](zotero://open-pdf/library/items/PDFKEY12) [h](zotero://open-pdf/library/items/PDFKEY12?page=iv&annotation=ANNKEY34) '
    + '[item](zotero://select/library/items/ABCD2345) [x](zotero://open-pdf/library/items/PDFKEY12?page=1&run=1) [y](zotero://debug) [z](zotero://open-pdf/library/items/pdfkey12?page=1)');
  assert.match(out, /<a href="zotero:\/\/open-pdf\/library\/items\/PDFKEY12\?page=4" class="zotero" title="Opens in Zotero">Fig\. 1<\/a>/);
  assert.match(out, /<a href="zotero:\/\/open-pdf\/library\/items\/PDFKEY12" class="zotero" title="Opens in Zotero">pdf<\/a>/);
  assert.match(out, /<a href="zotero:\/\/open-pdf\/library\/items\/PDFKEY12\?page=iv&amp;annotation=ANNKEY34" class="zotero"/);
  assert.match(out, /<a href="zotero:\/\/select\/library\/items\/ABCD2345" class="zotero"/);
  assert.equal((out.match(/class="zotero"/g) ?? []).length, 4);
  for (const w of ['x', 'y', 'z']) assert.match(out, new RegExp(`<a class="dead" title="[^"]*">${w}</a>`));
  assert.doesNotMatch(out, /target=/, 'Zotero opens; no empty tab is left behind');
});

test('Obsidian\'s comments are hidden, on lines of their own and inside a line; the blocks around them keep their lines', () => {
  const note = '# Depth\n%% begin core_components %%\n%% end core_components %%\n%% begin review %%\n### Method\n\n- A loss.\n%% end review %%\n'
    + '%% begin paper_state %%\n%%\n> status:: no read\n> rate:: 0\n%%\n> ai_score:: 7\n> code_url:: None\n%% end paper_state %%\nWords %% hidden %% shown, 50% of them.\n';
  const r = renderDoc(note, ctx()).html;
  assert.doesNotMatch(r, /%%|begin|status|rate::/);
  assert.match(r, /<h1 data-l="1-1">Depth<\/h1>\n<h3 data-l="5-5">Method<\/h3>/);
  assert.match(r, /<li data-l="7-7">A loss\.<\/li>/, 'the region\'s end is not joined to the last item');
  assert.match(r, /<blockquote data-l="14-15">\n<p data-l="14-15">ai_score:: 7<br>\ncode_url:: None<\/p>\n<\/blockquote>/, 'each field keeps its line');
  assert.match(r, /<p data-l="17-17">Words {2}shown, 50% of them\.<\/p>/);
  const kept = html('%% not closed\n\nText.\n\n%% opens\n```\nx %% y\n```\n\n`a %% b %% c`\n');
  assert.match(kept, /<p>%% not closed<\/p>/, 'a lone sign hides nothing');
  assert.match(kept, /<p>%% opens<\/p>\n<pre><code>x %% y\n<\/code><\/pre>/, 'a comment never closes inside code');
  assert.match(kept, /<code>a %% b %% c<\/code>/);
  assert.match(html('First line\nsecond line'), /First line\nsecond line/, 'other lines run on as before');
});

test('a picture inside the openspec folder is drawn through the asset request, as the doc writes it; one from anywhere else is not loaded', () => {
  const out = html('![chart](figures/chart.png) ![remote](https://example.org/track.png) ![inline](data:image/png;base64,AAAA) ![up](../../x.png) ![text](notes.txt)');
  assert.match(out, /<img src="\/v1\/projects\/atlas\/asset\?item=add-head%3Aopenspec%2Feval\.md&amp;path=figures%2Fchart\.png" alt="chart" loading="lazy">/);
  assert.equal((out.match(/<img/g) ?? []).length, 1);
  assert.doesNotMatch(out, /src="https:|src="data:/);
  assert.match(out, /<span class="img-off" title="https:\/\/example\.org\/track\.png">image not loaded: remote<\/span>/);
  assert.match(out, /image not loaded: up/);
  assert.match(out, /image not loaded: text/);
  assert.match(html('![m](../figs/depth%20map.svg)', ctx('findings/a.md')), /path=\.\.%2Ffigs%2Fdepth%2520map\.svg/);
  assert.ok(isPicture('a/b.SVG') && isPicture('x.webp') && !isPicture('x.pdf'));
  assert.equal(resolvePath('findings/a.md', '../figs/x.png'), 'figs/x.png');
  assert.equal(resolvePath('a.md', '../x.png'), null);
});

test('tables, strikethrough, code with its language, and task boxes are drawn', () => {
  const out = html('| a | b | c |\n|---|---|---|\n| 1 | 2 | 3 |\n\n~~old~~\n\n```python\nprint("<b>")\n```\n\n- [ ] open\n- [x] done\n- plain\n');
  assert.match(out, /<div class="table-wrap" data-cols="3"><table>/);
  assert.match(out, /<s>old<\/s>/);
  assert.match(out, /<pre data-lang="python"><code>print\(&quot;&lt;b&gt;&quot;\)\n<\/code><\/pre>/);
  assert.match(out, /<li class="task"><span class="cbx"><\/span>\s*open<\/li>/);
  assert.match(out, /<li class="task"><span class="cbx" data-on><\/span>\s*done<\/li>/);
});

test('a mermaid fence becomes a diagram block that keeps its source as text, each line with its line of the file', () => {
  const out = renderDoc('# T\n\n```mermaid\ngraph LR\n  A["<b>x</b>"] --> B\n\n  B --> C\n```\n', ctx()).html;
  assert.match(out, /<div class="doc-diagram" data-diagram=""><pre data-l="3-8" data-lang="mermaid" data-diagram-source=""><code><span data-l="4-4">graph LR<\/span>\n<span data-l="5-5"> {2}A\[&quot;&lt;b&gt;x&lt;\/b&gt;&quot;\] --&gt; B<\/span>\n\n<span data-l="7-7"> {2}B --&gt; C<\/span>\n<\/code><\/pre><\/div>/);
  // the source's text is the block's, whatever marks its lines
  assert.equal(out.replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"'), 'T\ngraph LR\n  A["<b>x</b>"] --> B\n\n  B --> C\n\n');
});

test('a callout keeps its kind and its title', () => {
  const out = html('> [!warning] Check the scale\n> Metric depth needs metric labels.\n');
  assert.match(out, /<blockquote class="callout callout-warn">\s*<div class="callout-title">Check the scale<\/div>\s*<p>Metric depth needs metric labels\.<\/p>/);
});

test('Dataview uses paper fields from the source once, even in a hidden comment, and keeps both scripts folded and escaped', () => {
  const out = html('```dataviewjs\ndv.paragraph("<script>widget()</script>");\n```\n\n```dataview\nTABLE rate\n```\n\n'
    + '> status:: old state\n\n%% begin paper_state %%\n\n%%\n> status:: no read\n> rate:: 2\n> interesting_rate:: 4\n'
    + '> ai_score:: 10\n> code_url:: https://example.org/code?a=1&b=2\n%%\n');
  const visible = out.replace(/<details\b[\s\S]*?<\/details>/g, '');
  assert.equal((visible.match(/class="paper-state"/g) ?? []).length, 1);
  assert.match(visible, /<span class="paper-status">no read<\/span>/);
  assert.match(visible, /<dt>Rate<\/dt><dd><span class="paper-stars" title="2 of 5">★★☆☆☆<\/span>/);
  assert.match(visible, /<dt>Interest<\/dt><dd><span class="paper-stars" title="4 of 5">★★★★☆<\/span>/);
  assert.match(visible, /<dt>AI score<\/dt><dd>10<\/dd>/);
  assert.match(visible, /<a href="https:\/\/example\.org\/code\?a=1&amp;b=2" class="ext" target="_blank" rel="noopener noreferrer">Open code<\/a>/);
  // a block of the five lines of before has no project_url: no page, after Code
  assert.match(visible, /<dt>Code<\/dt><dd><a [^>]*>Open code<\/a><\/dd><\/div><div><dt>Project page<\/dt><dd>no page<\/dd><\/div><\/dl>/);
  assert.doesNotMatch(visible, /widget\(\)|TABLE rate|begin paper_state|<pre|<button/);
  assert.equal((out.match(/<details class="dataview-source"><summary data-nodiff="">Dataview script · not run on this page<\/summary>/g) ?? []).length, 2);
  assert.match(out, /<pre data-lang="dataviewjs"><code>dv\.paragraph\(&quot;&lt;script&gt;widget\(\)&lt;\/script&gt;&quot;\);\n<\/code><\/pre>\n<\/details>/);
  assert.match(out, /<pre data-lang="dataview"><code>TABLE rate\n<\/code><\/pre>\n<\/details>/);
});

test('Dataview without paper fields is just a fold; partial state clamps stars and names missing or invalid code links', () => {
  const out = html('```dataview\nstatus:: shown as source\n```\n\n```text\nrate:: 4\n```\n');
  assert.match(out, /^<details class="dataview-source"><summary data-nodiff="">Dataview script · not run on this page<\/summary>\n<pre data-lang="dataview"><code>status:: shown as source\n<\/code><\/pre>\n<\/details>/);
  assert.doesNotMatch(out, /paper-state/);
  for (const url of ['', 'None', 'https://', 'javascript:alert(1)', 'file:///paper', '//example.org/code']) {
    const partial = html(`~~~dataview\nTABLE rate\n~~~\n\n%% rate:: 8 %%\n> interesting_rate:: -1\n\n%% code_url:: ${url} %%\n`);
    assert.match(partial, /title="5 of 5">★★★★★/);
    assert.match(partial, /title="0 of 5">☆☆☆☆☆/);
    assert.match(partial, /<dt>Code<\/dt><dd>no code<\/dd>/);
    assert.doesNotMatch(partial, /<a\b/);
    const paged = html(`~~~dataview\nTABLE rate\n~~~\n\n%% rate:: 8 %%\n\n%% project_url:: ${url} %%\n`);
    assert.match(paged, /<dt>Project page<\/dt><dd>no page<\/dd>/);
    assert.doesNotMatch(paged, /<a\b/);
  }
});

test('the paper state of six lines shows the project page after the code', () => {
  const out = html('```dataviewjs\ndv.paragraph("w");\n```\n\n%% begin paper_state %%\n\n%%\n> status:: reading\n> rate:: 2\n> interesting_rate:: 4\n'
    + '> ai_score:: 8\n> code_url:: None\n> project_url:: https://surfsplatting.github.io/?a=1&b=2\n%%\n\n%% end paper_state %%\n');
  const visible = out.replace(/<details\b[\s\S]*?<\/details>/g, '');
  assert.match(visible, /<dt>Code<\/dt><dd>no code<\/dd><\/div><div><dt>Project page<\/dt><dd><a href="https:\/\/surfsplatting\.github\.io\/\?a=1&amp;b=2" class="ext" target="_blank" rel="noopener noreferrer">Open page<\/a><\/dd><\/div><\/dl>/);
  assert.doesNotMatch(visible, /project_url::/);
});

test('admonitions share callout tones, render nested Markdown, and keep source lines after their options', () => {
  const note = '---\nkey: value\n---\n\n````ad-warning\ntitle: Check <scale>\ncollapse: closed\nicon: flag\ncolor: 1,2,3\n\n'
    + '```text\n@inproceedings{example}\n```\n\n- See [[findings/a|the finding]] and $x+y$.\n\ntitle: body text\ncolor: also body text\n````\n';
  const { html: out, properties } = renderDoc(note, ctx());
  assert.deepEqual(properties, [['key', 'value']]);
  assert.match(out, /<blockquote class="callout callout-warn" data-l="5-19">\n<details><summary class="callout-title" data-l="6-6">Check &lt;scale&gt;<\/summary>/);
  assert.match(out, /<pre data-l="11-13" data-lang="text"><code>@inproceedings\{example\}\n<\/code><\/pre>/);
  assert.match(out, /<li data-l="15-15">See <a [^>]+>the finding<\/a> and <span class="math" data-math="inline">x\+y<\/span>\.<\/li>/);
  assert.match(out, /<p data-l="17-18">title: body text\ncolor: also body text<\/p>/);
  assert.doesNotMatch(out, /collapse:|icon:|color: 1,2,3/);
});

test('admonition collapse aliases, default titles and unknown kinds', () => {
  for (const collapse of ['close', 'closed', 'collapsed', 'open']) {
    const out = html(`\`\`\`ad-success\ncollapse: ${collapse}\n\nDone.\n\`\`\`\n`);
    assert.ok(out.startsWith(`<blockquote class="callout callout-ok">\n<details${collapse === 'open' ? ' open' : ''}><summary class="callout-title">Success</summary>`));
  }
  assert.match(html('```ad-custom-kind\nA note.\n```\n'), /^<blockquote class="callout">\n<div class="callout-title">Custom-kind<\/div>\n<p>A note\.<\/p>/);
  assert.match(html('```ad-abstract\ntitle: Abstract\n\nA note.\n```\n'), /^<blockquote class="callout">\n<div class="callout-title">Abstract<\/div>/);
});

test('Obsidian marks render inline Markdown and snap RGB and RGBA to the annotation palette', () => {
  assert.match(html('<mark>**gap** and [[findings/a|evidence]]</mark>'), /<mark><strong>gap<\/strong> and <a [^>]+>evidence<\/a><\/mark>/);
  const colours = { FFD400: 'yellow', FF6666: 'red', '5FB236': 'green', '2EA8E5': 'blue', A28AE5: 'purple', E56EEE: 'magenta', F19837: 'orange', AAAAAA: 'grey' };
  for (const [hex, colour] of Object.entries(colours)) {
    assert.equal(html(`<mark style="background: #${hex}">word</mark>`), `<p><mark class="hl-${colour}">word</mark></p>\n`);
    assert.equal(html(`<mark style="background-color:#${hex.toLowerCase()}80;">word</mark>`), `<p><mark class="hl-${colour}">word</mark></p>\n`);
  }
  assert.equal(html('<mark style="background: #FFD40180;">word</mark>'), '<p><mark class="hl-yellow">word</mark></p>\n');
  assert.equal(html('<mark>`</mark>`</mark>'), '<p><mark><code>&lt;/mark&gt;</code></mark></p>\n');
});

test('only the named mark and break forms are recognized; all other raw HTML stays text', () => {
  const out = html('a<br>b<br/>c<br />d\n\n<mark style="background:url(javascript:alert(1))">one</mark> <mark onclick="x()">two</mark> '
    + '<mark style="background:#FFD400;color:red">three</mark> <mark>unclosed\n\n<mark\n\n'
    + '<br onclick="x()"> <br > <script>x()</script> <img src=x onerror=x()> <details open><summary>x</summary></details>');
  assert.match(out, /<p>a<br>\nb<br>\nc<br>\nd<\/p>/);
  assert.match(out, /&lt;mark style=&quot;background:url\(javascript:alert\(1\)\)&quot;&gt;one&lt;\/mark&gt;/);
  assert.match(out, /&lt;mark onclick=&quot;x\(\)&quot;&gt;two&lt;\/mark&gt;/);
  assert.match(out, /&lt;mark style=&quot;background:#FFD400;color:red&quot;&gt;three&lt;\/mark&gt;/);
  assert.match(out, /&lt;mark&gt;unclosed<\/p>\n<p>&lt;mark<\/p>/);
  assert.doesNotMatch(out, /<mark|<br[ /]|<script|<img|<details>/);
  assert.match(html('`<mark>x</mark><br>`'), /<code>&lt;mark&gt;x&lt;\/mark&gt;&lt;br&gt;<\/code>/);
});

test('a wiki link names an item in review when there is one, and is plain text when there is none', () => {
  const out = html('See [[a]] and [[findings/a|the finding]] and [[elsewhere]] and [[05-math/Geometry/Projective Geometry|projective]] and `[[code]]`.');
  assert.match(out, /<a href="#\/p\/atlas\/i\/add-head%3Aopenspec%2Ffindings%2Fa\.md" class="in">a<\/a>/);
  assert.match(out, /<a href="#\/p\/atlas\/i\/add-head%3Aopenspec%2Ffindings%2Fa\.md" class="in">the finding<\/a>/);
  assert.match(out, /<span class="wiki-out" title="A page of the vault, not in review: elsewhere">elsewhere<\/span>/);
  assert.match(out, /<span class="wiki-out" title="A page of the vault, not in review: 05-math\/Geometry\/Projective Geometry">projective<\/span>/, 'a math chapter is named, not a broken link');
  assert.match(out, /<code>\[\[code\]\]<\/code>/);
});

test('a wiki embed\'s picture is looked for beside the doc, at the openspec folder\'s top, then in an attachments folder', () => {
  assert.deepEqual(embedPaths('notes/deep/a.md', 'my plot.png'), ['my plot.png', '../../my plot.png', 'attachments/my plot.png', '../../attachments/my plot.png']);
  assert.deepEqual(embedPaths('a.md', 'plot.png'), ['plot.png', 'attachments/plot.png'], 'at the top the two places are one');
  assert.deepEqual(embedPaths('notes/a.md', 'figures/plot.png'), ['figures/plot.png', '../figures/plot.png'], 'a name with a folder: beside the doc and from the top');
  const out = html('![[my plot.png]]', ctx('notes/my doc #1.md'));
  const item = 'item=add-head%3Aopenspec%2Fnotes%2Fmy%20doc%20%231.md';
  assert.match(out, new RegExp(`<img src="/v1/projects/atlas/asset\\?${item}&amp;path=my%20plot\\.png" alt="my plot\\.png" loading="lazy" data-try="`));
  assert.match(out, /data-try="[^"]*path=\.\.%2Fmy%20plot\.png [^"]*path=attachments%2Fmy%20plot\.png [^"]*path=\.\.%2Fattachments%2Fmy%20plot\.png"/);
  assert.doesNotMatch(html('![[plot.png]]'), /data-try="[^"]*\.\./, 'nothing above the openspec folder');
});

test('every block carries the file lines it stands on, counted with the properties block', () => {
  const src = '---\ntitle: Depth\n---\n# Depth\n\nFirst paragraph\non two lines.\n\n- one\n- two\n\n$$\nx^2\n$$\n';
  const r = renderDoc(src, ctx());
  assert.deepEqual(r.properties, [['title', 'Depth']]);
  assert.match(r.html, /<h1 data-l="4-4">Depth<\/h1>/);
  assert.match(r.html, /<p data-l="6-7">First paragraph\non two lines\.<\/p>/);
  assert.match(r.html, /<ul data-l="9-10">/);
  assert.match(r.html, /<li data-l="10-10">two<\/li>/);
  assert.match(r.html, /<p class="math-block" data-l="12-14">/);
});

test('the properties at the top of a doc are taken out of its text', () => {
  const { properties, body } = splitFrontmatter('---\ntitle: Depth eval\ntags: [a, b]\n---\n# Depth\n');
  assert.deepEqual(properties, [['title', 'Depth eval'], ['tags', '[a, b]']]);
  assert.equal(body, '# Depth\n');
  assert.deepEqual(splitFrontmatter('# No properties\n---\nx: 1\n---\n'), { properties: [], body: '# No properties\n---\nx: 1\n---\n' });
});

const inline = (tex: string) => `<span class="math" data-math="inline">${tex}</span>`;
const display = (tex: string) => `<span class="math" data-math="display">${tex}</span>`;

test('a formula between dollar signs is handed on as its source, to be drawn by the page', () => {
  assert.equal(html('The loss $L = \\sum_i d_i^2$ is small.').trim(), `<p>The loss ${inline('L = \\sum_i d_i^2')} is small.</p>`);
  assert.equal(html('In a line: $$x^2$$ shown.').trim(), `<p>In a line: ${display('x^2')} shown.</p>`);
  assert.equal(html('Before.\n\n$$\nE = mc^2\n$$\n\nAfter.\n').replace(/\n/g, ''), `<p>Before.</p><p class="math-block">${display('E = mc^2')}</p><p>After.</p>`);
});

test('money, escaped dollars and code are not formulas; a formula\'s source is escaped', () => {
  for (const src of ['It costs $5 and $10 today.', 'A lone $ sign.', 'Escaped \\$a$ here.', 'Spaced $ a $ out.']) assert.doesNotMatch(html(src), /class="math"/, src);
  assert.doesNotMatch(html('Code `$a$` stays.'), /class="math"/);
  const out = html('Bad $<img src=x onerror=alert(1)>$.');
  assert.doesNotMatch(out, /<img/);
  assert.match(out, /data-math="inline">&lt;img src=x onerror=alert\(1\)&gt;<\/span>/);
});

test('words that may hold formulas: the words escaped, the formulas handed on', () => {
  assert.equal(mathText('Compare $\\delta_1$ & <b>RMSE</b> at $5 or more'), `Compare ${inline('\\delta_1')} &amp; &lt;b&gt;RMSE&lt;/b&gt; at $5 or more`);
  assert.equal(mathText('no formula "here"'), 'no formula &quot;here&quot;');
});

test('nothing of a doc is dropped for being nested deeply', () => {
  const list = Array.from({ length: NEST + 5 }, (_, i) => `${'  '.repeat(i)}- item ${i}`).join('\n') + '\n\nThe end of the doc.\n';
  const out = html(list);
  assert.match(out, /class="too-deep"/);
  assert.match(out, /The end of the doc\./);
});

// ---- == as written (60), and direction controls drawn as marks (64) ----
test('==words== in a doc are a highlight: the mark a worker leaves on a point master decided', () => {
  assert.match(html('- **Projection:** ==equisolid for all fisheye sets== (decided by master)'), /<strong>Projection:<\/strong> <mark>equisolid for all fisheye sets<\/mark> \(decided by master\)/);
  assert.match(html('A ==**bold** and `code` inside== one.'), /<mark><strong>bold<\/strong> and <code>code<\/code> inside<\/mark>/, 'what is written inside is drawn inside');
  assert.match(html('Two ==first== and ==second== marks.'), /<mark>first<\/mark> and <mark>second<\/mark>/);
  assert.match(html('| a | b |\n|---|---|\n| ==cell== | x |'), /<td>\s*<mark>cell<\/mark>\s*<\/td>/, 'in a table cell too');
  assert.doesNotMatch(html('if a == b and c == d then'), /<mark>/);
  assert.match(html('if a == b and c == d then'), /a == b and c == d/);
  assert.doesNotMatch(html('an ==unclosed mark'), /<mark>/);
  assert.match(html('`==in code==` and\n\n```\n==in a block==\n```\n'), /<code>==in code==<\/code>/);
  assert.doesNotMatch(html('`==in code==` and\n\n```\n==in a block==\n```\n'), /<mark>/);
  assert.doesNotMatch(html('Heading\n=======\n\n===== five\n'), /<mark>/);
  assert.match(html('=single= and ===three==='), /=single= and =<mark>three<\/mark>=/, 'a sign too many on each side stays a sign');
  assert.match(html('x ===three== y'), /x =<mark>three<\/mark> y/);
});

test('== inside a word is a sign, not a mark: a condition an agent wrote keeps its equals signs', () => {
  assert.match(html('The test passes when pred==gt and loss==0 holds.'), /pred==gt and loss==0 holds\./);
  assert.match(html('| a | b |\n|---|---|\n| x | a==b==c |'), /<td>a==b==c<\/td>/, 'in a table cell too');
  assert.match(html('x==y or ==a marked phrase== here.'), /x==y or <mark>a marked phrase<\/mark> here\./, 'a mark after a space still works beside one inside a word');
  assert.match(html('word==not a mark== and'), /word==not a mark== and/, 'a mark that opens inside a word does not pair');
  assert.match(html('An ==open mark==closed inside a word'), /An ==open mark==closed inside a word/, 'nor one that closes inside a word');
  assert.match(html('v2==3 and ==ok==, (==ok==) "==ok==" end'), /v2==3 and <mark>ok<\/mark>, \(<mark>ok<\/mark>\) &quot;<mark>ok<\/mark>&quot; end/, 'after a space or punctuation it is a mark');
  assert.match(html('été==ok== and ==ok==ü'), /été==ok== and ==ok==ü/, 'a letter of any alphabet is part of the word');
  assert.match(html('这是==重点==内容'), /这是<mark>重点<\/mark>内容/, 'a script written without spaces between words has no words to be inside of');
  assert.match(html('Escaped \\==not a mark\\== end.'), /Escaped ==not a mark== end\./);
  assert.doesNotMatch(html('See https://example.org/?a==b==c end.'), /<mark>/);
});

test('== between punctuation is a sign: a mark opens after the start, a space or an opening mark, and closes before the end, a space or closing punctuation', () => {
  for (const src of ['Check type(x)=="int" and type(y)=="str" here.', 'f(a)==(b) and g(c)==(d)', 'a[i]==b[i] and c[j]==(d)', 'x)==(y and z)==(w', 'see "a"=="b" or "c"=="d"']) {
    const out = html(src);
    assert.doesNotMatch(out, /<mark>/, src);
    assert.equal((out.match(/==/g) ?? []).length, (src.match(/==/g) ?? []).length, `${src}: every sign kept`);
  }
  assert.match(html('Done: ==all six sets==.'), /Done: <mark>all six sets<\/mark>\./);
  assert.match(html('- ==first== item\n- (==second==)\n'), /<li><mark>first<\/mark> item<\/li>\n<li>\(<mark>second<\/mark>\)<\/li>/);
  assert.match(html('| a | b |\n|---|---|\n| ==x== | [==y==](findings/a.md) |'), /<td><mark>x<\/mark><\/td>\n<td><a href="#\/p\/atlas\/i\/add-head%3Aopenspec%2Ffindings%2Fa\.md" class="in"><mark>y<\/mark><\/a><\/td>/);
  assert.match(html('**==bold mark==** and ==**mark bold**== and ==[link](findings/a.md)=='), /<strong><mark>bold mark<\/mark><\/strong> and <mark><strong>mark bold<\/strong><\/mark> and <mark><a [^>]*>link<\/a><\/mark>/);
  assert.match(html('“==quoted==” and [==bracketed==] and _==under==_'), /“<mark>quoted<\/mark>” and \[<mark>bracketed<\/mark>\] and <em><mark>under<\/mark><\/em>/);
  assert.match(html('==ok==; ==ok==: ==ok==! ==ok==? ==ok==…'), /^<p>(<mark>ok<\/mark>[;:!?…] ?){5}<\/p>/);
  assert.match(html('结果==正确且状态==完成'), /结果<mark>正确且状态<\/mark>完成/);
  assert.match(html('这是==重点==，然后'), /这是<mark>重点<\/mark>，然后/);
});

test('== that encloses no letter or digit, or touches <, > or =, is a sign: an operator an agent wrote keeps its signs', () => {
  for (const src of [
    'Replace "==" with "is" in the doc, and keep "==" for values.',
    'Use (==) and (==) here.',
    'forward ==> pass, backward <== grads',
    'Set mode =="fast" when x== 3.',
    'assert loss ==0 and acc== 1',
    'a ==> b ==> c and x <== y',
    'both == and == stand alone',
    '[==] and [==] in brackets',
    'if pred==gt then',
  ]) {
    const out = html(src);
    assert.doesNotMatch(out, /<mark>/, src);
    assert.equal((out.match(/==/g) ?? []).length, (src.match(/==/g) ?? []).length, `${src}: every sign kept`);
  }
  assert.match(html('The plan: ==equisolid for all sets== (decided).'), /<mark>equisolid for all sets<\/mark> \(decided\)/);
  assert.match(html('==3 of 4 sets== passed, and "==ok==" too.'), /<mark>3 of 4 sets<\/mark> passed, and &quot;<mark>ok<\/mark>&quot; too\./);
  assert.match(html('Keep "==" for values, and ==this one== is marked.'), /Keep &quot;==&quot; for values, and <mark>this one<\/mark> is marked\./, 'a lone sign beside a real mark');
  assert.match(html('a ==> b, then ==the point== stands.'), /a ==&gt; b, then <mark>the point<\/mark> stands\./, 'an arrow beside a real mark');
  assert.match(html('结果==正确且状态==完成，==重点==。'), /结果<mark>正确且状态<\/mark>完成，<mark>重点<\/mark>。/);
});

test('a highlight carries nothing but its words: no attribute, and markup inside it is text', () => {
  const out = html('==x <img src=x onerror=alert(1)> [x](javascript:alert(1))==');
  assert.match(out, /<mark>x &lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(out, /<mark [^>]*>|<img|href="javascript/i);
});

test('a direction control in a doc is drawn as its named mark: in words, bold, a link, a highlight, code and a table; a formula\'s is left to math.ts', () => {
  const rlo = '‮', mark = '<span class="bidi" data-bidi="RLO" title="right-to-left override (U+202E): drawn as a mark, it turns no text here">‮</span>';
  assert.equal(html(`is ${rlo}devorppa ton`), `<p>is ${mark}devorppa ton</p>\n`);
  for (const src of [`**a${rlo}b**`, `[a${rlo}b](https://example.org)`, `==a${rlo}b==`, `\`a${rlo}b\``, `| h |\n|---|\n| a${rlo}b |`]) {
    const out = html(src);
    assert.ok(out.includes(`a${mark}b`), `${src}: ${out}`);
    assert.equal(out.split('‮').length - 1, 1, `${src}: the control itself kept once, inside its mark`);
  }
  assert.match(html(`$x${rlo}y$`), /<span class="math" data-math="inline">x‮y<\/span>/, 'a formula\'s source as written: math.ts shows it as written and names the mark');
  assert.match(html('‏71 → 93‏'), /data-bidi="RLM"[^>]*title="right-to-left mark \(U\+200F\): drawn as a mark, it reorders no text here"/);
  assert.match(mathText(`a question ${rlo}devorppa ton`), /data-bidi="RLO"/, 'a question\'s words too');
});
