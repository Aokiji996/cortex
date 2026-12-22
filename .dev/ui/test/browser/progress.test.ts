// A progress page (`openspec/progress/<project>/<page>.md`): Markdown the page draws itself, with the component
// library's components drawn in place as islands, under the page's own policy. Each of the eight kinds of content is
// drawn (an image, a diagram, a chart, a formula, an SVG and an HTML file, a video, a comparison, a splat and a point
// cloud); a component shows its drawing and its caption and nothing else: its tools are picture buttons in its corner,
// and its source is hidden until there is a reason to show it; the caption is the doc's own text, selected and
// commented on like any sentence, and a comment on it is a comment on those words of the call; what changed since an
// approval is marked in the caption, and a call that is new, changed or removed by one word above it, its source hidden
// until its switch shows it with the change marked in it; a splat and a point cloud
// start as a box and load only on Enable, and Disable, or "Disable all", frees them; the files come through the hub's
// `media` request, a video in parts; the Progress view lists what is merged, by project and newest first, and draws a
// page read only. Any other document reads a call as text.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Locator, Page } from 'playwright-core';
import { callStore, CHROME_ARGS, closeChrome, DIST, doc, flat, GPU_ARGS, Hub, itemAt, selectWords, until, withPage, type StandIn } from '../harness.ts';

CHROME_ARGS.push(...GPU_ARGS);

const here = dirname(fileURLToPath(import.meta.url));
/** The component library's own test files: a chart's figure, a clip, a scene, a cloud. */
const FIXTURES = join(here, '..', '..', '..', 'present', 'components', 'test', 'components', 'fixtures');
const MEDIA = ['a.png', 'b.png', 'chart.json', 'figure.svg', 'widget.html', 'clip-short.mp4', 'splat.ply', 'cloud.pcd'];

const P = 'progress', WT = 'w1';
const PAGE = `# 26-12-21 Depth head

The ablation shows a clear gain on the indoor split.

![The teaser of the paper](media/a.png)

$$E = mc^2$$

\`\`\`mermaid caption="From A to B"
flowchart LR
  A --> B
\`\`\`

::chart{src="media/chart.json" height=300 caption="The ablation"}

::svg{src="media/figure.svg" caption="The pipeline, drawn as one arrow"}

::html{src="media/widget.html" height=200 caption="The widget in its frame"}

::video{src="media/clip-short.mp4" caption="A test pattern of two seconds"}

:::compare[Before and after the new head]{mode=slider}
![Before](media/a.png)
![After](media/b.png)
:::

::splat{src="media/splat.ply" height=300 caption="The scene after 30k steps"}

::pointcloud{src="media/cloud.pcd" height=300}

:::note
A box of the library is a callout here.
:::

The closing paragraph stands after the components.
`;
const ITEM = doc(WT, 'progress/depth/26-12-21.md'), at = itemAt(P, ITEM);
const CHANGED = doc(WT, 'progress/depth/26-12-22.md');
const LOST = doc(WT, 'progress/depth/26-12-23.md');
const OTHER = doc(WT, 'changes/notes/notes.md');
const lineOf = (text: string, words: string) => text.split('\n').findIndex((l) => l.includes(words)) + 1;

let h: Hub, cc: StandIn;

before(async () => {
  h = await Hub.start();
  h.project(P);
  for (const f of MEDIA) h.fake.media.set(`${P}/depth/${f}`, readFileSync(join(FIXTURES, f)));
  h.fake.media.set(`${P}/slam/a.png`, readFileSync(join(FIXTURES, 'a.png')));
  // what is merged: two pages of depth, one of slam, and a file that is no page
  h.write(P, doc('', 'progress/depth/26-12-20.md'), '# 26-12-20 Depth\n\nThe merged page of the day before.\n\n::chart{src="media/chart.json" height=260 caption="The merged ablation"}\n\n::splat{src="media/splat.ply" height=260}\n\n```mermaid caption="What is merged, drawn"\ngraph LR\n  A[Start] --> B[End]\n```\n');
  h.write(P, doc('', 'progress/depth/26-11-02.md'), '# 26-11-02 Depth\n\nAn older page.\n');
  h.write(P, doc('', 'progress/slam/26-12-01.md'), '# 26-12-01 SLAM\n\n![a](media/a.png)\n');
  h.write(P, doc('', 'progress/depth/notes/deep.md'), '# No page\n');
  h.write(P, doc('', 'project.md'), '# progress\n');
  // in review: today's page, a page approved and then changed, and a document that is no progress page
  h.write(P, ITEM, PAGE);
  h.write(P, OTHER, '# Notes\n\n::chart{src="media/chart.json"}\n\nNo component is drawn here.\n');
  cc = await h.agent(P, WT, 'cc');
  await cc.review(ITEM);
  await cc.review(OTHER);
  const was = '# 26-12-22\n\nA first line.\n\n::chart{src="media/chart.json" height=300 caption="The ablation"}\n\n::video{src="media/clip-short.mp4" caption="A test pattern of two seconds"}\n\n::svg{src="media/figure.svg" caption="An arrow that stays"}\n';
  await cc.review(h.write(P, CHANGED, was));
  await h.http('POST', `/v1/projects/${P}/approve`, { item: CHANGED, hash: await h.hash(P, CHANGED) });
  await cc.review(h.write(P, CHANGED, `${was.replace('height=300', 'height=340').replace('A first line.', 'A first line, changed.').replace('of two seconds', 'of two seconds, looped')}\n::html{src="media/widget.html" height=120 caption="A widget that is new"}\n`));
  // a page approved and then changed by one component taken out; another of its components names a file that is not there
  const held = '# 26-12-23\n\nA line.\n\n::svg{src="media/figure.svg" caption="An arrow that goes"}\n\n::svg{src="media/gone.svg" caption="A file that is not there"}\n\nThe end.\n';
  await cc.review(h.write(P, LOST, held));
  await h.http('POST', `/v1/projects/${P}/approve`, { item: LOST, hash: await h.hash(P, LOST) });
  await cc.review(h.write(P, LOST, held.replace('::svg{src="media/figure.svg" caption="An arrow that goes"}\n\n', '')));
});
after(async () => { await closeChrome(); await h.stop(); });

/** Notes every refusal of the page's policy, from the page's start. */
const WATCH_POLICY = `window.__said = []; window.addEventListener('message', (e) => window.__said.push(e.data)); window.__policy = []; document.addEventListener('securitypolicyviolation', (e) => window.__policy.push(e.effectiveDirective + ' blocked ' + (e.blockedURI || 'inline')));`;
const refusals = (page: Page) => page.evaluate(() => (window as unknown as { __policy: string[] }).__policy);
const call = (page: Page, name: string, n = 0) => page.locator(`.review .doc-body .doc-call[data-call="${name}"]`).nth(n);
const mediaAt = (file: string, wt = WT) => `${h.url}/v1/projects/${P}/media/depth/${file}${wt ? `?worktree=${wt}` : ''}`;

test('each of the eight kinds of content is drawn in a progress page, under the page\'s own policy', () => withPage(h, [at, undefined, WATCH_POLICY] as const, async (o) => {
  const page = o.page, body = page.locator('.review .doc-body');
  // the policy the page is served with: what the components need, and nothing from outside the hub
  const policy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(readFileSync(join(DIST, 'index.html'), 'utf8'))![1];
  assert.equal(policy, "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; media-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'");
  assert.equal(await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')), policy);
  await body.locator('h1').waitFor();
  assert.equal(flat(await body.locator('h1').textContent()), '26-12-21 Depth head');

  // 1. an image, from the project's media
  const img = body.locator('img[alt="The teaser of the paper"]');
  await until(() => img.evaluate((x) => (x as HTMLImageElement).complete && (x as HTMLImageElement).naturalWidth > 0), 'the picture is drawn through the media request');
  assert.equal(await img.getAttribute('src'), mediaAt('a.png'));
  // 2. a formula and 3. a diagram, drawn by the page itself as in any document
  await body.locator('.math-block .katex').waitFor();
  await body.locator('.doc-diagram:not([data-call]) .doc-diagram-view svg').waitFor({ timeout: 15000 });

  // the calls: each a block that keeps its source, with the library's component drawn over it
  assert.deepEqual(await body.locator('.doc-call').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.call)), ['chart', 'svg', 'html', 'video', 'compare', 'splat', 'pointcloud']);
  await call(page, 'chart').locator('.doc-call-view figure[data-component="chart"]').waitFor({ timeout: 15000 });
  assert.equal(flat(await call(page, 'chart').locator(':scope > pre').textContent()), '::chart{src="media/chart.json" height=300 caption="The ablation"}');
  assert.equal(await call(page, 'chart').locator('figure').getAttribute('data-line'), String(lineOf(PAGE, '::chart')));

  // 4. a chart: Plotly drew it, with its caption
  await call(page, 'chart').scrollIntoViewIfNeeded();
  await call(page, 'chart').locator('.js-plotly-plot .main-svg').first().waitFor({ timeout: 20000 });
  await until(async () => (await call(page, 'chart').locator('[data-pp-content]').getAttribute('data-pp-state')) === 'ready', 'the chart is ready', 20000);
  assert.equal(flat(await call(page, 'chart').locator('figcaption').textContent()), 'The ablation');
  // the caption is the page's own, the doc's text: the library draws none of its own, and names its figure by it
  assert.equal(await call(page, 'chart').locator('.doc-call-view figcaption').count(), 0);
  assert.equal(await call(page, 'chart').locator(':scope > pre > figcaption').count(), 1);
  assert.equal(await call(page, 'chart').locator('figure').getAttribute('aria-label'), 'The ablation');

  // the picture and the diagram have their captions under them too: the picture's words, the diagram's after its language
  assert.equal(flat(await body.locator('.doc-fig .doc-caption').textContent()), 'The teaser of the paper');
  assert.equal(flat(await body.locator('.doc-diagram > figcaption').textContent()), 'From A to B');
  assert.equal(await body.locator('.doc-diagram > figcaption').isVisible(), true);

  // 5. an SVG placed in the page, and an HTML file in a sandboxed frame, its script run
  await call(page, 'svg').scrollIntoViewIfNeeded();
  await call(page, 'svg').locator('.doc-call-view [data-pp-content] svg').waitFor({ timeout: 10000 });
  await call(page, 'html').scrollIntoViewIfNeeded();
  const frame = call(page, 'html').locator('iframe');
  await frame.waitFor();
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(await frame.getAttribute('src'), mediaAt('widget.html'));
  const widget = await until(() => page.frames().find((f) => f.url() === mediaAt('widget.html')), 'the frame holds the widget');
  await until(async () => (await widget.evaluate(() => document.getElementById('w')?.textContent ?? '')) === 'widget', 'the widget is drawn');
  assert.equal(await widget.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(255, 0, 0)', 'its own style is its own');
  await until(() => page.evaluate(() => (window as unknown as { __said: unknown[] }).__said.includes('pp-widget-ran')), 'the widget\'s script ran');
  // the framed file runs as a page of no origin: it cannot read the hub
  assert.equal(await widget.evaluate(() => window.origin), 'null');
  assert.equal(await widget.evaluate(() => fetch('/v1/projects', { mode: 'no-cors' }).then((r) => r.type, () => 'refused')), 'opaque', 'an answer of the hub is closed to it');

  // 6. a video: its first frame's size is known, and nothing more of it is loaded before play
  await call(page, 'video').scrollIntoViewIfNeeded();
  const video = call(page, 'video').locator('video');
  await video.waitFor({ timeout: 15000 });
  await until(() => video.evaluate((v) => (v as HTMLVideoElement).readyState >= 1 && (v as HTMLVideoElement).videoWidth > 0), 'the video knows its size', 15000);
  assert.equal(await video.getAttribute('preload'), 'metadata');
  assert.equal(await video.evaluate((v) => (v as HTMLVideoElement).currentSrc), mediaAt('clip-short.mp4'));
  assert.equal(await video.evaluate((v) => (v as HTMLVideoElement).paused), true);
  assert.ok(h.fake.mediaLog.some((l) => /^GET depth\/clip-short\.mp4 bytes=/.test(l)), `the video is read in parts: ${h.fake.mediaLog.filter((l) => l.includes('clip')).join(' | ')}`);

  // 7. a comparison: two pictures under the slider
  await call(page, 'compare').scrollIntoViewIfNeeded();
  const pictures = call(page, 'compare').locator('.doc-call-view img');
  await until(async () => (await pictures.count()) === 2 && (await pictures.evaluateAll((all) => all.every((x) => (x as HTMLImageElement).complete && (x as HTMLImageElement).naturalWidth > 0))), 'both pictures of the comparison are drawn', 15000);
  assert.deepEqual(await pictures.evaluateAll((all) => all.map((x) => (x as HTMLImageElement).src)), [mediaAt('a.png'), mediaAt('b.png')]);
  await call(page, 'compare').locator('[data-rcs="handle-container"], [role="slider"]').first().waitFor();
  assert.equal(flat(await call(page, 'compare').locator('figcaption').textContent()), 'Before and after the new head', 'a comparison\'s label is its caption');

  // 8. a splat and a point cloud: each a box with its file's name and size and Enable, nothing of the file read
  for (const [name, file] of [['splat', 'splat.ply'], ['pointcloud', 'cloud.pcd']] as const) {
    await call(page, name).scrollIntoViewIfNeeded();
    const box = call(page, name).locator('[data-pp-disabled]');
    await box.waitFor();
    const size = h.fake.media.get(`${P}/depth/${file}`)!.length;
    await until(async () => flat(await box.textContent()) === `${file}${(size / 1000).toFixed(0)} kBEnable`, `the box names ${file} and its size, ${size} bytes`);
    assert.equal(await box.locator('button').textContent(), 'Enable');
    assert.equal(await call(page, name).locator('canvas').count(), 0);
    assert.deepEqual(h.fake.mediaLog.filter((l) => l.includes(file)), [`HEAD depth/${file}`], 'only its size was asked for');
  }
  assert.equal(await page.locator('.review .doc-live').count(), 0, 'no viewer is enabled');

  // the library's box is a callout; the text after the components is the page's own
  assert.equal(flat(await body.locator('blockquote.callout').textContent()), 'Note A box of the library is a callout here.');
  assert.match(flat(await body.locator('p').last().textContent()), /^The closing paragraph stands after the components\.$/);
  assert.deepEqual(await refusals(page), [], 'the policy refused nothing');
}));

/** Whether a call's source is shown: the text of its call around the caption. */
const sourceShown = (page: Page, name: string) => call(page, name).locator(':scope > pre > code').first().isVisible();
const opacity = (page: Page, name: string) => call(page, name).locator('[data-pp-tools]').evaluate((el) => getComputedStyle(el).opacity);
/** The word above a call that says what changed in it ('' for none), and whether it is in the colour of the diff's `tone`. */
const markOf = (block: Locator, tone = 'ok') => block.evaluate((el, tone) => {
  const s = getComputedStyle(el, '::after'), probe = document.createElement('span');
  probe.style.color = `var(--${tone})`;
  el.append(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return { word: s.content === 'none' || s.content === 'normal' || s.display === 'none' ? '' : s.content.replace(/^"|"$/g, ''), toned: s.color === colour, high: el.querySelector('.doc-call-view')!.getBoundingClientRect().top - el.getBoundingClientRect().top };
}, tone);

test('a component shows its drawing and its caption alone: its tools are picture buttons in its corner, and its source is hidden until master asks for it', () => withPage(h, [at] as const, async (o) => {
  const page = o.page, video = call(page, 'video');
  await call(page, 'chart').locator('.js-plotly-plot .main-svg').first().waitFor({ timeout: 20000 });
  for (const name of ['chart', 'svg', 'html', 'video', 'compare', 'splat']) {
    await call(page, name).locator('[data-pp-tools]').waitFor({ state: 'attached', timeout: 15000 });
    assert.equal(await sourceShown(page, name), false, `the source of ${name} is hidden`);
    assert.equal(await call(page, name).locator(':scope > pre > figcaption').isVisible(), true, `the caption of ${name} is shown`);
    // nothing with words on it stands around a component: no "Fullscreen", no "Comment on this"
    assert.deepEqual((await call(page, name).locator('button').allTextContents()).filter((t) => t.trim()), name === 'splat' ? ['Enable'] : [], name);
  }
  assert.equal(await page.locator('.review .doc-call-pick').count(), 0);

  // the tools: the page's source switch and the library's Fullscreen, one small bar in the figure's top right corner
  await video.scrollIntoViewIfNeeded();
  const bar = video.locator('[data-pp-tools]'), flip = video.locator('button[data-act="call-source"]');
  assert.deepEqual(await bar.locator('button').evaluateAll((all) => all.map((b) => [b.getAttribute('aria-label'), (b as HTMLElement).title])), [['Show the source', 'Show the source'], ['Fullscreen', 'Fullscreen']]);
  await page.mouse.move(2, 2);
  await until(async () => (await opacity(page, 'video')) === '0', 'the bar is hidden while the pointer is elsewhere');
  await video.locator('.doc-call-view').hover();
  await until(async () => (await opacity(page, 'video')) === '1', 'the bar is shown while the pointer is over the figure');
  const [tools, figure] = [(await bar.boundingBox())!, (await video.locator('figure').boundingBox())!];
  assert.ok(tools.y - figure.y < 16 && figure.x + figure.width - (tools.x + tools.width) < 16 && tools.width < 80, `the bar stands in the corner: ${JSON.stringify([tools, figure])}`);

  // the switch shows the call as it is written, the caption in its place in it, and hides it again
  assert.equal(await flip.getAttribute('aria-pressed'), 'false');
  await flip.click();
  await until(() => sourceShown(page, 'video'), 'the source is shown');
  assert.deepEqual([await flip.getAttribute('aria-pressed'), await flip.getAttribute('aria-label')], ['true', 'Hide the source']);
  assert.equal(flat(await video.locator(':scope > pre').innerText()), '::video{src="media/clip-short.mp4" caption="A test pattern of two seconds"}');
  assert.equal(await sourceShown(page, 'chart'), false, 'only this call shows its source');
  // by the keyboard too: the bar shows while the keyboard is on one of its buttons, and a press with the mouse leaves
  // no bar behind once the pointer is gone
  await page.mouse.move(2, 2);
  await until(async () => (await opacity(page, 'video')) === '0', 'the bar is hidden again');
  await page.keyboard.press('Tab');
  await until(async () => (await opacity(page, 'video')) === '1', 'the bar is shown for the keyboard');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Fullscreen');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await until(async () => !(await sourceShown(page, 'video')), 'the source is hidden again');
  assert.equal(await flip.getAttribute('aria-pressed'), 'false');

  // a component without a caption says so in the caption's place, and names the fix
  const cloud = call(page, 'pointcloud');
  await cloud.scrollIntoViewIfNeeded();
  assert.equal(flat(await cloud.locator('.doc-nocaption').textContent()), 'No caption: nothing to comment on. Write one in the call: caption="…"');
  assert.equal(await cloud.locator('.doc-nocaption').isVisible(), true);
  assert.equal(await cloud.locator('figcaption').count(), 0);
  assert.equal(await sourceShown(page, 'pointcloud'), false);
}));

/** Brings a place of the page into view and waits until it stands still there: a component above it that takes its
 *  size late (a video once its first frame is known, a comparison once its pictures are) moves what is under it. */
async function atRest(page: Page, place: ReturnType<Page['locator']>): Promise<void> {
  await place.scrollIntoViewIfNeeded();
  let was = -1, same = 0;
  await until(async () => {
    const y = (await place.boundingBox())?.y ?? -1;
    same = y === was ? same + 1 : 0;
    was = y;
    if (same < 8) await page.waitForTimeout(50);
    return same >= 8;
  }, 'the place stands still', 15000);
  await place.scrollIntoViewIfNeeded();
}

type Sent = { text: string; anchor: { lines: [number, number]; quote: string; prefix?: string; suffix?: string } };

test('a comment on a component is made on its caption: it is anchored on those words of the call, and found again after a reload and an edit above it', () => withPage(h, [at] as const, async (o) => {
  const page = o.page, video = call(page, 'video'), caption = video.locator(':scope > pre > figcaption');
  await call(page, 'chart').locator('.js-plotly-plot .main-svg').first().waitFor({ timeout: 20000 });
  const stage = (await call(page, 'chart').locator('.doc-call-view').elementHandle())!;
  // words before the components, and words after them: the lines are the file's
  await selectWords(page, '.review .doc-body', 'a clear gain');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('On which split?');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  await atRest(page, page.locator('.review .doc-body p', { hasText: 'The closing paragraph' }));
  await selectWords(page, '.review .doc-body', 'closing paragraph stands');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('Say what comes next.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  // a component: words of its caption are selected with the mouse, and the page's own menu opens on them
  await atRest(page, caption);
  await selectWords(page, '.review .doc-body .doc-call[data-call="video"] figcaption', 'test pattern', 'two');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  // while it is written, and once it is added, its passage is marked in the caption
  await until(async () => flat(await caption.locator('mark.hl').textContent().catch(() => '')) === 'test pattern of two', 'the passage being commented is marked in the caption');
  assert.match(flat(await page.locator('.composer .cmt-where').textContent()), new RegExp(`Line ${lineOf(PAGE, '::video')}(?!\\d)`));
  await page.locator('.composer textarea').fill('A longer clip, please.');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  assert.equal(await page.locator('.cmt[data-draft]').count(), 3);
  assert.deepEqual((await page.locator('.review .doc-body mark.hl[data-draft]').allTextContents()).map(flat), ['a clear gain', 'test pattern of two', 'closing paragraph stands'], 'the three passages are marked in the doc');
  assert.equal(flat(await caption.locator('mark.hl[data-draft]').textContent()), 'test pattern of two', 'the caption\'s words are marked');
  assert.equal(await sourceShown(page, 'video'), false, 'a comment on the caption shows no source');
  // the components stand where they were drawn: the marks did not draw the doc anew
  assert.equal(await stage.evaluate((el) => el.isConnected), true);
  // a click on the comment's card shows its passage: the caption
  await page.locator('.cmt[data-draft]').nth(2).click();
  await until(() => caption.locator('mark.hl.is-active').count().then((n) => n === 1), 'the caption\'s mark is shown from the card');

  // a reload: the comment waits in this browser, and its passage is found in the caption again
  await page.reload();
  await call(page, 'chart').locator('.js-plotly-plot .main-svg').first().waitFor({ timeout: 20000 });
  await until(async () => flat(await caption.locator('mark.hl[data-draft]').textContent().catch(() => '')) === 'test pattern of two', 'the caption is marked again after a reload');
  // an edit above the component: its line moves, and the passage is found where the caption stands now
  const edited = PAGE.replace('The ablation shows', 'A new paragraph comes first.\n\nThe ablation shows');
  h.write(P, ITEM, edited);
  assert.equal(lineOf(edited, '::video'), lineOf(PAGE, '::video') + 2);
  await page.reload();
  await call(page, 'chart').locator('.js-plotly-plot .main-svg').first().waitFor({ timeout: 20000 });
  await until(async () => flat(await caption.locator('mark.hl[data-draft]').textContent().catch(() => '')) === 'test pattern of two', 'the caption is marked again after the edit');
  assert.equal(await page.locator('.cmt[data-draft][data-lost]').count(), 0, 'no passage is lost');
  await until(async () => new RegExp(`Line ${lineOf(edited, '::video')}(?!\\d)`).test(flat(await page.locator('.cmt[data-draft]').nth(2).locator('.cmt-where').textContent())), `the comment names the caption's line as it is now, ${lineOf(edited, '::video')}: ${(await page.locator('.cmt[data-draft] .cmt-where').allTextContents()).join(' | ')}`);

  await page.locator('button[data-act="send"]').click();
  await until(async () => (await h.item(P, ITEM))?.comments?.length === 3, 'the hub holds the three comments');
  const comments = (await h.item(P, ITEM)).comments as Sent[];
  assert.deepEqual(comments.map((c) => [c.text, c.anchor.lines, c.anchor.quote]), [
    ['On which split?', [lineOf(edited, 'a clear gain'), lineOf(edited, 'a clear gain')], 'a clear gain'],
    ['Say what comes next.', [lineOf(edited, 'closing paragraph'), lineOf(edited, 'closing paragraph')], 'closing paragraph stands'],
    ['A longer clip, please.', [lineOf(edited, '::video'), lineOf(edited, '::video')], 'test pattern of two'],
  ]);
  // the passage is the caption's words where the call's line holds them: what stands around it is the call's own text
  const row = edited.split('\n')[lineOf(edited, '::video') - 1]!, on = comments[2]!.anchor;
  assert.equal(row, '::video{src="media/clip-short.mp4" caption="A test pattern of two seconds"}');
  assert.ok(row.includes(`${on.prefix!.slice(-12)}${on.quote}${on.suffix!.slice(0, 10)}`), `the surroundings are the source's: ${JSON.stringify(on)}`);
  assert.ok(on.prefix!.endsWith('caption="A ') && on.suffix!.startsWith(' seconds"}'), JSON.stringify(on));
  h.write(P, ITEM, PAGE);
  await cc.review(ITEM);                                // the agent's new review: the comments are dealt with
}));

test('a comment that stands on a call\'s source outside its caption shows the source, for as long as it stands', () => withPage(h, [at] as const, async (o) => {
  const page = o.page, video = call(page, 'video'), chart = call(page, 'chart');
  await chart.locator('.js-plotly-plot .main-svg').first().waitFor({ timeout: 20000 });
  // words of the source, selected once master switched the source on
  await video.scrollIntoViewIfNeeded();
  await video.locator('.doc-call-view').hover();
  await video.locator('button[data-act="call-source"]').click();
  await selectWords(page, '.review .doc-body .doc-call[data-call="video"] > pre', 'clip-short.mp4');
  await page.locator('.sel-menu button', { hasText: 'Comment' }).click();
  await page.locator('.composer textarea').fill('Which take is this?');
  await page.locator('.composer button', { hasText: 'Add' }).click();
  assert.equal(await video.locator(':scope > pre > code mark.hl[data-draft]').count(), 1, 'the source\'s words are marked');
  // the source stays for the comment: its switch is gone, and taking the switch's own mark off hides nothing
  assert.equal(await video.locator('button[data-act="call-source"]').isVisible(), false);
  await video.evaluate((el) => el.removeAttribute('data-source'));
  assert.equal(await sourceShown(page, 'video'), true);

  // a comment on a whole call, as "Comment on this" made them: its words are the call's line, the caption among them
  const whole = '::chart{src="media/chart.json" height=300 caption="The ablation"}';
  assert.equal(await sourceShown(page, 'chart'), false);
  await callStore(page, 'addDraft', { lines: [lineOf(PAGE, '::chart'), lineOf(PAGE, '::chart')], quote: whole }, 'Too small.');
  await until(() => sourceShown(page, 'chart'), 'the source of the call the old comment stands on is shown');
  assert.equal(flat((await chart.locator(':scope > pre mark.hl[data-draft]').allTextContents()).join('')), whole, 'the whole call is marked, its caption too');
  assert.equal(await page.locator('.cmt[data-draft][data-lost]').count(), 0);
  assert.equal(await sourceShown(page, 'svg'), false, 'no other call shows its source');

  // removed, each lets its source go again
  for (let n = 0; n < 2; n++) await page.locator('.cmt[data-draft] button[data-act="remove"]').first().click();
  await until(async () => !(await sourceShown(page, 'chart')) && !(await sourceShown(page, 'video')), 'the sources are hidden again');
}));

test('what changed since the approval is marked: a caption\'s words in the caption, a call new or changed by one word above it, drawn as it is now, its source hidden until its switch shows it', () => withPage(h, [itemAt(P, CHANGED)] as const, async (o) => {
  const page = o.page, body = page.locator('.review .doc-body'), chart = call(page, 'chart'), fresh = call(page, 'html');
  await chart.locator('.js-plotly-plot .main-svg').first().waitFor({ timeout: 20000 });
  assert.equal(flat(await body.locator('p ins').first().textContent()), ', changed');
  // the chart's height changed: the call is marked whole by its frame and by the word "Changed" above it, drawn as the
  // page is now, and its source stays hidden
  assert.equal(await chart.getAttribute('data-df'), 'changed', 'the chart\'s call changed');
  const changed = await markOf(chart, 'warn');
  assert.deepEqual([changed.word, changed.toned], ['Changed', true], 'one word, in the colour of a change');
  assert.equal(await sourceShown(page, 'chart'), false, 'a change shows no source by itself');
  assert.equal(await chart.locator(':scope > pre > figcaption').getAttribute('data-df'), null, 'its caption did not change');
  assert.equal(await chart.locator(':scope > pre > figcaption').isVisible(), true);
  assert.equal(await chart.locator('.doc-call-view [data-pp-content]').evaluate((el) => (el as HTMLElement).style.height), '340px', 'the chart is drawn as the page is now');
  // its tools stay, below the word: the word covers none of them
  await chart.scrollIntoViewIfNeeded();
  await chart.locator('.doc-call-view').hover();
  const flip = chart.locator('button[data-act="call-source"]');
  await until(async () => (await opacity(page, 'chart')) === '1', 'the tools are shown over the changed figure');
  assert.equal(await flip.isVisible(), true, 'the source switch is there');
  const [block, bar] = [(await chart.boundingBox())!, (await chart.locator('[data-pp-tools]').boundingBox())!];
  assert.ok(changed.high >= 20 && bar.y >= block.y + changed.high, `the word stands above the frame, the tools under it: ${JSON.stringify([changed.high, block, bar])}`);
  // the switch shows the source, the change marked in it as before
  await flip.click();
  await until(() => sourceShown(page, 'chart'), 'the switch shows the source');
  assert.equal(flat(await chart.locator(':scope > pre > code del.df-x').textContent()), '300');
  assert.equal(flat(await chart.locator(':scope > pre > code ins.df').textContent()), '340');
  assert.equal(await chart.locator(':scope > pre > code ins.df').isVisible(), true, 'what changed is marked in it');
  await flip.click();
  await until(async () => !(await sourceShown(page, 'chart')), 'and hides it again');
  // the video's caption changed, and nothing else of its call: the change is marked in the caption, no word, no source
  const video = call(page, 'video');
  await video.scrollIntoViewIfNeeded();
  assert.equal(await video.getAttribute('data-df'), null, 'the video\'s call did not change but in its caption');
  assert.equal((await markOf(video)).word, '');
  assert.equal(await video.locator(':scope > pre > figcaption').getAttribute('data-df'), 'changed');
  assert.equal(flat(await video.locator(':scope > pre > figcaption ins.df').textContent()), ', looped');
  assert.equal(await video.locator(':scope > pre > figcaption ins.df').isVisible(), true);
  assert.equal(await sourceShown(page, 'video'), false);
  await video.locator('video').waitFor({ timeout: 15000 });
  // a call that did not change shows nothing
  assert.equal(await call(page, 'svg').getAttribute('data-df'), null);
  assert.equal((await markOf(call(page, 'svg'))).word, '');
  assert.equal(await sourceShown(page, 'svg'), false);
  assert.equal(await call(page, 'svg').locator('[data-df], ins, del').count(), 0);
  // a new call: drawn, "New" above it in the colour of what was added, no source, its tools there
  await fresh.scrollIntoViewIfNeeded();
  await fresh.locator('.doc-call-view iframe').waitFor({ timeout: 15000 });
  assert.equal(await fresh.getAttribute('data-df'), 'added');
  const added = await markOf(fresh, 'ok');
  assert.deepEqual([added.word, added.toned], ['New', true]);
  assert.equal(await sourceShown(page, 'html'), false, 'a new call shows no source by itself');
  assert.equal(await fresh.locator('button[data-act="call-source"]').isVisible(), true, 'its switch is among its tools (shown by a pointer over the frame, not over the widget\'s own page)');
  // the changes of the components are steps of n and p like any other
  assert.match(flat(await page.locator('.review .titlerow').textContent()), /4 changes since your approval/);
  await page.keyboard.press('n');
  await page.keyboard.press('n');
  await until(() => chart.evaluate((el) => el.classList.contains('df-cur')), 'n steps to the changed call');
  await page.keyboard.press('n');
  await until(() => video.locator(':scope > pre > figcaption').evaluate((el) => el.classList.contains('df-cur')), 'and on to the changed caption');
  await page.keyboard.press('n');
  await until(() => fresh.evaluate((el) => el.classList.contains('df-cur')), 'and on to the new call');
  // with the changes hidden the page is read as it is now: no word, no frame, no source
  await page.keyboard.press('h');
  await until(async () => (await markOf(chart)).word === '' && (await markOf(fresh)).word === '', 'no word with the changes hidden');
  assert.equal(await chart.locator('.doc-call-view').evaluate((el) => getComputedStyle(el).outlineStyle), 'none');
  assert.equal(await sourceShown(page, 'chart'), false);
  assert.equal(await video.locator(':scope > pre > figcaption ins.df').evaluate((el) => getComputedStyle(el).textDecorationLine), 'none');
  await page.keyboard.press('h');
  await until(async () => (await markOf(chart)).word === 'Changed' && (await markOf(fresh)).word === 'New', 'and the words again with them');
}));

test('a component that could not be drawn shows its source, and a call taken out since the approval is drawn as it was under "Removed", without it', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page, body = page.locator('.review .doc-body');
  o.expect.push(/\/media\/depth\/gone\.svg/);            // the file that is not there
  await page.evaluate((to) => { location.hash = to; }, itemAt(P, LOST));
  await body.locator('h1').waitFor();
  // the component whose file is missing: the library's card says why, and the source is what master reads beside it
  const failed = body.locator('.doc-call[data-call="svg"]:not(.df-x)');
  await failed.locator('[data-pp-failure="not-found"]').waitFor({ timeout: 15000 });
  assert.equal(await failed.locator(':scope > pre > code').first().isVisible(), true, 'the source is shown');
  assert.equal(flat(await failed.locator(':scope > pre').innerText()), '::svg{src="media/gone.svg" caption="A file that is not there"}');
  assert.equal(await failed.locator('button[data-act="call-source"]').isVisible(), false, 'and is not switched off');
  // the call taken out: put back where it stood, drawn as it was under the word "Removed", its caption struck, its source
  // hidden; its switch shows the source as it was, struck, the caption in its place, once
  const gone = body.locator('.doc-call.df-x');
  assert.equal(await gone.count(), 1);
  await gone.locator('.doc-call-view [data-pp-content] svg').waitFor({ timeout: 10000 });
  const removed = await markOf(gone, 'err');
  assert.deepEqual([removed.word, removed.toned], ['Removed', true]);
  assert.equal(await gone.locator(':scope > pre > code').first().isVisible(), false, 'no source by itself');
  assert.equal(await gone.locator(':scope > pre > figcaption').count(), 1);
  assert.equal(flat(await gone.locator(':scope > pre > figcaption').innerText()), 'An arrow that goes');
  assert.match(await gone.locator(':scope > pre').evaluate((el) => getComputedStyle(el).textDecorationLine), /line-through/, 'its caption is struck');
  assert.equal(await body.locator(':scope > figcaption').count(), 0, 'its caption is not put back a second time beside it');
  assert.equal(await gone.locator('.doc-nocaption').count(), 0, 'it lacks no caption');
  await gone.scrollIntoViewIfNeeded();
  await gone.locator('.doc-call-view').hover();
  await gone.locator('button[data-act="call-source"]').click();
  await until(() => gone.locator(':scope > pre > code').first().isVisible(), 'its switch shows the source');
  assert.equal(flat(await gone.locator(':scope > pre').innerText()), '::svg{src="media/figure.svg" caption="An arrow that goes"}');
  await gone.locator('button[data-act="call-source"]').click();
  assert.match(flat(await page.locator('.review .titlerow').textContent()), /1 change since your approval/, 'a call taken out is a change');
  // no passage of the doc reads the call that is gone
  await selectWords(page, '.review .doc-body', 'The end');
  await page.locator('.sel-menu').waitFor();
  // with the changes hidden it is gone, as every removed thing
  await page.keyboard.press('Escape');
  await page.keyboard.press('h');
  await until(async () => !(await gone.isVisible()), 'the removed call goes with the changes hidden');
}));

test('Enable loads a scene and draws it; Disable frees its 3D surface and its worker; Disable all frees every one', () => withPage(h, [at, undefined, WATCH_POLICY] as const, async (o) => {
  const page = o.page, splat = call(page, 'splat'), cloud = call(page, 'pointcloud');
  await splat.scrollIntoViewIfNeeded();
  await splat.locator('[data-pp-disabled] button').waitFor();
  h.fake.mediaLog.length = 0;
  const workers = page.workers().length;
  await splat.locator('[data-pp-disabled] button').click();
  await until(async () => (await splat.locator('[data-pp-content]').getAttribute('data-pp-state')) === 'ready', 'the splat is drawn', 40000);
  assert.ok(h.fake.mediaLog.includes('GET depth/splat.ply'), 'the scene was read once enabled');
  assert.equal(await splat.locator('canvas').count(), 1);
  // the scene is on the canvas: pixels that are not the background
  const drawn = await splat.locator('canvas').evaluate((c) => {
    const copy = document.createElement('canvas'), canvas = c as HTMLCanvasElement;
    copy.width = canvas.width; copy.height = canvas.height;
    const g = copy.getContext('2d')!;
    g.drawImage(canvas, 0, 0);
    const d = g.getImageData(0, 0, copy.width, copy.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]! > 0) n++;
    (window as unknown as { __gl: WebGL2RenderingContext }).__gl = canvas.getContext('webgl2') as WebGL2RenderingContext;
    return n;
  });
  assert.ok(drawn > 500, `the splat drew ${drawn} pixels`);
  assert.equal(await page.evaluate(() => (window as unknown as { __gl: WebGL2RenderingContext }).__gl.isContextLost()), false);
  assert.ok(page.workers().length > workers, 'the scene sorts in a worker');
  const live = page.locator('.review .doc-live');
  assert.equal(flat(await live.locator('.cap').textContent()), '1 3D viewer enabled');

  // Disable, the component's own button, among its tools once it is enabled
  const withScene = page.workers().length;
  await splat.locator('.doc-call-view').hover();
  assert.deepEqual(await splat.locator('[data-pp-tools] button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label'))), ['Reset view', 'Disable', 'Show the source', 'Fullscreen']);
  await splat.locator('button[aria-label="Disable"]').click();
  await splat.locator('[data-pp-disabled]').waitFor();
  assert.equal(await page.evaluate(() => (window as unknown as { __gl: WebGL2RenderingContext }).__gl.isContextLost()), true, 'the 3D surface is given back');
  assert.equal(await splat.locator('canvas').count(), 0);
  await until(() => page.workers().length < withScene, 'the scene\'s sort worker is ended');
  await until(async () => (await live.count()) === 0, 'no viewer is enabled any more');

  // Disable pressed at once, while the scene still loads: the load is stopped, nothing is thrown (the page's trouble is
  // looked at when this test ends) and no worker stays behind but the reader the library keeps for the next scene
  const idle = page.workers().length;
  for (let n = 0; n < 3; n++) {
    await splat.locator('[data-pp-disabled] button').click();
    await splat.locator('button[aria-label="Disable"]').click();
    await splat.locator('[data-pp-disabled]').waitFor();
  }
  await page.waitForTimeout(1200);
  assert.equal(await splat.locator('canvas').count(), 0);
  assert.ok(page.workers().length <= idle, `no worker of a stopped load is left: ${page.workers().length} now, ${idle} before`);

  // both enabled, then one press on "Disable all"
  await splat.locator('[data-pp-disabled] button').click();
  await cloud.scrollIntoViewIfNeeded();
  await cloud.locator('[data-pp-disabled] button').click();
  // it draws once it is near the screen: the scene above, enabled again, may take its size late and move it away, so it
  // is brought into view until it is drawn, as master would scroll to it
  await until(async () => {
    await cloud.scrollIntoViewIfNeeded();
    return (await cloud.locator('[data-pp-content]').getAttribute('data-pp-state')) === 'ready';
  }, 'the point cloud is drawn', 40000);
  await until(async () => flat(await live.locator('.cap').textContent()) === '2 3D viewers enabled', 'both are counted');
  await page.evaluate(() => { (window as unknown as { __all: WebGL2RenderingContext[] }).__all = [...document.querySelectorAll('.doc-call canvas')].map((c) => (c as HTMLCanvasElement).getContext('webgl2') as WebGL2RenderingContext); });
  assert.equal(await page.evaluate(() => (window as unknown as { __all: unknown[] }).__all.length), 2);
  await live.locator('button[data-act="disable-all"]').click();
  await until(async () => (await page.locator('.review .doc-body [data-pp-disabled]').count()) === 2, 'both boxes are back');
  assert.deepEqual(await page.evaluate(() => (window as unknown as { __all: WebGL2RenderingContext[] }).__all.map((g) => g.isContextLost())), [true, true]);
  assert.equal(await page.locator('.doc-call canvas').count(), 0);
  await until(async () => (await live.count()) === 0, 'the line of the enabled viewers is gone');
  assert.deepEqual(await refusals(page), [], 'the policy refused nothing');
}));

test('the Progress view lists what is merged, by project and newest first, and draws a page read only with its components', () => withPage(h, ['#/inbox'] as const, async (o) => {
  const page = o.page;
  await page.locator('.side a[data-entry="progress"]').click();
  const view = page.locator('.view.progress-view');
  await view.locator('.progress-group').first().waitFor();
  assert.equal(await page.locator('.side a[data-entry="progress"]').getAttribute('aria-current'), 'true');
  assert.deepEqual(await view.locator('.progress-group').evaluateAll((gs) => gs.map((g) => [(g as HTMLElement).dataset.project, [...g.querySelectorAll('.ft-file')].map((a) => a.textContent)])),
    [['depth', ['26-12-20', '26-11-02']], ['slam', ['26-12-01']]], 'the merged pages alone: the page in review is in its worktree');
  assert.equal(flat(await view.locator('.progress-group h2').first().textContent()), 'depth · 2');

  await view.locator('.progress-group[data-project="depth"] .ft-file', { hasText: '26-12-20' }).click();
  const shown = page.locator('.view.progress-page');
  await shown.locator('.doc-body h1').waitFor();
  assert.equal(new URL(page.url()).hash, '#/progress/depth/26-12-20');
  assert.equal(flat(await shown.locator('.doc-body h1').textContent()), '26-12-20 Depth');
  assert.equal(flat(await shown.locator('.pill.state').textContent()), 'Read only');
  await shown.locator('.doc-call[data-call="chart"] .js-plotly-plot .main-svg').first().waitFor({ timeout: 20000 });
  // the media of what is merged come from the main checkout
  assert.ok(h.fake.mediaLog.includes('GET depth/chart.json'));
  await shown.locator('.doc-call[data-call="splat"] [data-pp-disabled] button', { hasText: 'Enable' }).waitFor();
  // reading only: a component is its drawing and its caption; no source and no switch for it, its own tools (a chart's
  // zoom and Enlarge) and Fullscreen among its tools, and no line about a caption that is not there
  const merged = shown.locator('.doc-call[data-call="chart"]');
  assert.equal(await merged.locator(':scope > pre > code').first().isVisible(), false);
  assert.equal(flat(await merged.locator(':scope > pre > figcaption').textContent()), 'The merged ablation');
  assert.equal(await merged.locator(':scope > pre > figcaption').isVisible(), true);
  await merged.locator('.doc-call-view').hover();
  assert.deepEqual(await merged.locator('[data-pp-tools] button').evaluateAll((all) => all.filter((b) => (b as HTMLElement).offsetParent !== null).map((b) => b.getAttribute('aria-label'))), ['Zoom in', 'Zoom out', 'Show the whole (double click)', 'Select a region to zoom', 'Enlarge', 'Fullscreen']);
  assert.equal(await shown.locator('button[data-act="call-source"]:visible').count(), 0);
  assert.equal(await shown.locator('.doc-call[data-call="splat"] .doc-nocaption').isVisible(), false);
  assert.deepEqual((await shown.locator('.doc-call button').allTextContents()).filter((t) => t.trim()), ['Enable']);
  assert.equal(await page.locator('.margin, .composer, button[data-act="approve"]').count(), 0);
  await selectWords(page, '.progress-page .doc-body', 'merged page');
  assert.equal(await page.locator('.sel-menu').count(), 0, 'a selection opens no menu');
  // nor does a click on a part of a drawn diagram, or on its ground
  const drawing = shown.locator('.doc-diagram .doc-diagram-view');
  await drawing.locator('g.pele-node[data-id="B"]').click({ timeout: 15000 });
  await drawing.click({ position: { x: 6, y: 6 } });
  await page.waitForTimeout(150);
  assert.equal(await page.locator('.sel-menu').count(), 0, 'a click on a diagram opens no menu');
  assert.equal(await drawing.locator('.is-over').count(), 0);

  // Newer and Older step through the project's pages
  assert.equal(await shown.locator('[data-act="newer"]').getAttribute('aria-disabled'), 'true');
  await shown.locator('a[data-act="older"]').click();
  await until(async () => flat(await page.locator('.view.progress-page .doc-body h1').textContent()) === '26-11-02 Depth', 'the older page is shown');
  assert.equal(new URL(page.url()).hash, '#/progress/depth/26-11-02');
  await page.locator('.view.progress-page a[data-act="newer"]').click();
  await until(async () => flat(await page.locator('.view.progress-page .doc-body h1').textContent()) === '26-12-20 Depth', 'the newer page is shown again');
  await page.locator('.view.progress-page .titlerow a', { hasText: 'Progress' }).click();
  await view.locator('.progress-group').first().waitFor();

  // a page merged meanwhile joins the list by itself
  h.write(P, doc('', 'progress/slam/26-12-09.md'), '# 26-12-09 SLAM\n');
  await until(async () => (await view.locator('.progress-group[data-project="slam"] .ft-file').allTextContents()).join(' ') === '26-12-09 26-12-01', 'the new page is listed first', 25000);
}));

test('a document that is no progress page reads a call as text', () => withPage(h, [itemAt(P, OTHER)] as const, async (o) => {
  const page = o.page, body = page.locator('.review .doc-body');
  await body.locator('h1').waitFor();
  assert.equal(await body.locator('.doc-call').count(), 0);
  assert.match(flat(await body.textContent()), /::chart\{src="media\/chart\.json"\}/);
}));
