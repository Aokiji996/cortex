// A progress page's text (markdown.ts): which document is one, the media a page names, a component call as a block
// that keeps its source, the caption of a call, a diagram and a picture as the doc's own text (and the line in its place
// where a figure has none), the library's boxes and blocks; and the list of the merged pages (progress.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionAt, fenceCaption, mediaPath, progressProject, renderDoc, type DocContext } from '../../src/markdown.ts';
import { pagePath, progressPages } from '../../src/progress.ts';
import type { TreeFile } from '../../src/types.ts';

/** A page of the project `atlas` as its review draws it, and any other document beside it. */
const ctx = (path = 'progress/atlas/26-12-21.md'): DocContext => {
  const c: DocContext = {
    path, files: new Set([path, 'progress/atlas/fig.png']),
    assetUrl: (w) => `/v1/projects/progress/asset?path=${encodeURIComponent(w)}`,
    routeTo: (p) => `#/p/progress/i/${encodeURIComponent(p)}`,
  };
  const project = progressProject(path);
  if (project) c.present = { mediaBase: `v1/projects/progress/media/${project}/`, mediaUrl: (rel) => `v1/projects/progress/media/${project}/${rel}?worktree=w` };
  return c;
};
const html = (src: string, c = ctx()) => renderDoc(src, c).html;

test('a progress page is a Markdown file right inside a project\'s folder under progress/', () => {
  assert.equal(progressProject('progress/atlas/26-12-21.md'), 'atlas');
  assert.equal(progressProject('progress/a b/x.md'), 'a b');
  for (const p of ['progress/26-12-21.md', 'progress/atlas/deep/26-12-21.md', 'progress/atlas/fig.png', 'changes/progress/atlas/x.md', 'specs/progress/x.md', 'progress/atlas/'])
    assert.equal(progressProject(p), null, p);
});

test('a media file is named by a path under media/, and by no path that leaves it', () => {
  assert.equal(mediaPath('media/depth.png'), 'depth.png');
  assert.equal(mediaPath('./media/run 1/a.spz'), 'run 1/a.spz');
  assert.equal(mediaPath('media/run%201/a.spz?x=1#y'), 'run 1/a.spz');
  assert.equal(mediaPath('media/a/../b.png'), 'b.png');
  for (const w of ['media', 'media/', 'fig.png', '../media/a.png', 'media/../../a.png', 'media/../a.png', '/etc/media/a.png', 'https://example.org/media/a.png',
    '//example.org/media/a.png', 'media\\a.png', 'media/.hidden', 'media/a/.git/x', 'media/%E0%A4%A', 'data:image/png;base64,AAAA'])
    assert.equal(mediaPath(w), null, w);
});

const NO_CAPTION = (tag: string, fix: string) => `<${tag} class="doc-nocaption" data-nodiff="">No caption: nothing to comment on. ${fix}</${tag}>`;

test('a call on a line of its own is a block that keeps its source and names its component', () => {
  const out = html('# Week\n\n::chart[Loss]{src="media/loss.json" height="320"}\n\nAfter.\n');
  assert.ok(out.includes('<div class="doc-call" data-diagram="" data-call="chart"><pre data-l="3-3" data-lang="present" data-diagram-source=""><code>::chart[Loss]{src=&quot;media/loss.json&quot; height=&quot;320&quot;}</code></pre>'
    + NO_CAPTION('p', 'Write one in the call: caption=&quot;…&quot;') + '</div>'), out);
  assert.match(out, /<p data-l="5-5">After\.<\/p>/);
  for (const name of ['svg', 'html', 'splat', 'pointcloud', 'video'])
    assert.match(html(`::${name}{src="media/x"}\n`), new RegExp(`data-call="${name}"`), name);
});

test('a comparison is one block with its lines, source kept whole', () => {
  const out = html('Before.\n\n:::compare{caption="Ours"}\n![a](media/a.png)\n![b](media/b.png)\n:::\n\nAfter.\n');
  assert.ok(out.includes('data-call="compare"><pre data-l="3-6" data-lang="present" data-diagram-source=""><code>:::compare{caption=&quot;</code><figcaption data-l="3-3">Ours</figcaption><code>&quot;}\n![a](media/a.png)\n![b](media/b.png)\n:::</code></pre></div>'), out);
  assert.match(out, /<p data-l="8-8">After\.<\/p>/);
  assert.doesNotMatch(out, /<img/, 'the pictures of a comparison are the component\'s to draw');
});

/** The text of a rendered block, tags taken off and the entities of the source put back. */
const textOf = (out: string) => out.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

test('a call\'s caption is the caption\'s characters of its source, in their place in it', () => {
  const src = '::video{src="media/clip.mp4" loop="true" caption="A test pattern of 2 seconds, looped"}';
  const out = html(`Above.\n\n${src}\n`);
  assert.ok(out.includes('<code>::video{src=&quot;media/clip.mp4&quot; loop=&quot;true&quot; caption=&quot;</code><figcaption data-l="3-3">A test pattern of 2 seconds, looped</figcaption><code>&quot;}</code>'), out);
  assert.doesNotMatch(out, /doc-nocaption/);
  // the block's text is the source, character for character: a passage of the caption is a passage of the call's line
  assert.equal(textOf(/<pre[^>]*>(.*)<\/pre>/s.exec(out)![1]!), src);
  for (const [first, block, caption] of [
    ['::chart{src="a.json" caption="The loss"}', false, 'The loss'],
    ['::chart{caption=\'The "best" run\' src="a.json"}', false, 'The "best" run'],
    ['::chart{src="a.json" caption=Loss}', false, 'Loss'],
    ['::chart{caption="first" src="a.json" caption="the last one counts"}', false, 'the last one counts'],
    ['::chart{src="a caption=inside.json" caption="x < y & z"}', false, 'x < y & z'],
    [':::compare[Before and after]', true, 'Before and after'],
    [':::compare[A label]{mode="slider" caption="The caption wins"}', true, 'The caption wins'],
    ['::chart[A label is no caption of a line call]{src="a.json"}', false, null],
    [':::compare[A label]{caption=""}', true, null],
    ['::chart{src="a.json"}', false, null],
    ['::chart{src="a.json" caption}', false, null],
    ['::chart{src="a.json" caption="   "}', false, null],
    ['::chart', false, null],
    [':::compare', true, null],
  ] as const) {
    const at = captionAt(first, block);
    assert.equal(at ? first.slice(at[0], at[1]) : null, caption, first);
  }
});

test('a call without a caption says so in the caption\'s place, in a line of the page\'s own', () => {
  const out = html('::splat{src="media/garden.spz" caption=""}\n');
  assert.ok(out.includes('<code>::splat{src=&quot;media/garden.spz&quot; caption=&quot;&quot;}</code></pre>' + NO_CAPTION('p', 'Write one in the call: caption=&quot;…&quot;')), out);
  assert.doesNotMatch(out, /<figcaption/);
});

test('a diagram\'s caption stands after its language, and is drawn under it as the doc\'s text', () => {
  const out = html('Above.\n\n```mermaid caption="From data to depth"\nflowchart LR\n  a --> b\n```\n');
  assert.ok(out.includes('<div class="doc-diagram" data-diagram=""><pre data-l="3-6" data-lang="mermaid" data-diagram-source=""><code><span data-l="4-4">flowchart LR</span>\n<span data-l="5-5">  a --&gt; b</span>\n</code></pre><figcaption data-l="3-3">From data to depth</figcaption></div>'), out);
  assert.ok(html('```mermaid\nflowchart LR\n  a --> b\n```\n').includes('</pre>' + NO_CAPTION('p', 'Write one after the language: ```mermaid caption=&quot;…&quot;') + '</div>'));
  assert.equal(fenceCaption("mermaid caption='Two boxes'"), 'Two boxes');
  assert.equal(fenceCaption('mermaid caption=Pipeline'), 'Pipeline');
  assert.equal(fenceCaption('mermaid nocaption="x"'), undefined);
  assert.equal(fenceCaption('mermaid'), undefined);
});

test('a picture alone in its paragraph has its words under it; a title is the caption of any picture; a picture in a sentence has none', () => {
  const img = '<img src="v1/projects/progress/media/atlas/depth.png?worktree=w" alt="The depth map" loading="lazy">';
  assert.equal(html('![The depth map](media/depth.png)\n'), `<p class="doc-figure" data-l="1-1"><span class="doc-fig">${img}<span class="doc-caption">The depth map</span></span></p>\n`);
  assert.ok(html('![The depth map](media/depth.png "Frame 12, after 40k steps")\n').includes(`${img}<span class="doc-caption">Frame 12, after 40k steps</span>`));
  assert.ok(html('See ![The depth map](media/depth.png "Frame 12") here.\n').includes(`See <span class="doc-fig">${img}<span class="doc-caption">Frame 12</span></span> here.`));
  assert.ok(html('See ![The depth map](media/depth.png) here.\n').includes(`See ${img} here.`));
  const none = html('![](media/depth.png)\n');
  assert.ok(none.includes(NO_CAPTION('span', 'Write what the picture shows in its brackets: ![…](…)')), none);
  assert.doesNotMatch(html('See ![](media/depth.png) here.\n'), /doc-nocaption|doc-fig/);
});

test('a call is text: markup in it never becomes part of the page', () => {
  const out = html('::html{src="media/x.html" title="<img src=x onerror=alert(1)>"}\n');
  assert.doesNotMatch(out, /<img/);
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('a name the library does not have, a call inside a line, an indented one and a block never closed stay text', () => {
  assert.doesNotMatch(html('::script{src="x"}\n'), /data-call/);
  assert.doesNotMatch(html('Words ::chart{src="media/a.json"} here.\n'), /data-call/);
  assert.doesNotMatch(html('    ::chart{src="media/a.json"}\n'), /data-call/);
  assert.doesNotMatch(html(':::compare\n![a](media/a.png)\n'), /data-call/);
  assert.doesNotMatch(html('```\n::chart{src="media/a.json"}\n```\n'), /data-call/, 'a call in a code block is code');
});

test('the library\'s boxes are callouts; a deck\'s blocks are hidden, a page\'s shown', () => {
  const box = html(':::note[Read this]\nA **box**.\n:::\n');
  assert.match(box, /<blockquote class="callout[^"]*" data-l="1-3">\n<div class="callout-title">Read this<\/div>\n<p data-l="2-2">A <strong>box<\/strong>\.<\/p>\n<\/blockquote>/);
  assert.match(html(':::danger\nCareful.\n:::\n'), /<div class="callout-title">Danger<\/div>/);
  const out = html('A.\n\n:::speaker\nSay this.\n:::\n\n:::deck-only\nOnly slides.\n:::\n\n:::docs-only\nOnly pages.\n:::\n\n:::steps\n- one\n:::\n\nB.\n');
  assert.doesNotMatch(out, /Say this|Only slides/);
  assert.match(out, /<p data-l="12-12">Only pages\.<\/p>/);
  assert.match(out, /<li data-l="16-16">one<\/li>/);
  assert.match(out, /<p data-l="19-19">B\.<\/p>/);
});

test('a picture under media/ comes from the project\'s media; any other picture from the doc\'s folder as before', () => {
  const out = html('![depth](media/run/depth.png) ![fig](fig.png) ![web](https://example.org/a.png)\n');
  assert.match(out, /<img src="v1\/projects\/progress\/media\/atlas\/run\/depth\.png\?worktree=w" alt="depth" loading="lazy">/);
  assert.match(out, /<img src="\/v1\/projects\/progress\/asset\?path=fig\.png" alt="fig"/);
  assert.equal((out.match(/<img /g) ?? []).length, 2);
  assert.doesNotMatch(html('![out](media/../../x.png)\n'), /\/media\//, 'a path that leaves media/ is no media file');
});

test('any other document reads a call, a box and media/ as it always did', () => {
  const other = ctx('notes/atlas.md');
  assert.equal(other.present, undefined);
  const out = html('::chart{src="media/a.json"}\n\n:::note\nText.\n:::\n\n![d](media/depth.png)\n\n![fig](fig.png)\n\n```mermaid caption="x"\nflowchart LR\n```\n', other);
  assert.doesNotMatch(out, /data-call|callout|\/media\/|doc-caption|doc-nocaption|figcaption/);
  assert.match(out, /::chart\{src=&quot;media\/a\.json&quot;\}/);
});

const file = (path: string): TreeFile => ({ path, size: 1, modified_at: '2026-12-21T10:00:00Z' } as TreeFile);

test('the merged pages: by project, in each the newest first; nothing deeper and nothing that is no page', () => {
  const groups = progressPages(['progress/beta/26-12-01.md', 'progress/atlas/26-11-30.md', 'progress/atlas/26-12-21.md', 'progress/atlas/26-12-07.md',
    'progress/atlas/deep/x.md', 'progress/atlas/fig.png', 'progress/top.md', 'changes/a/proposal.md', 'project.md'].map(file));
  assert.deepEqual(groups.map((g) => [g.project, g.pages.map((p) => p.name)]), [['atlas', ['26-12-21', '26-12-07', '26-11-30']], ['beta', ['26-12-01']]]);
  assert.equal(groups[0]!.pages[0]!.path, 'progress/atlas/26-12-21.md');
  assert.equal(pagePath('atlas', '26-12-21'), 'progress/atlas/26-12-21.md');
  assert.deepEqual(progressPages([]), []);
});
