// What the Library and Math work out from the answers alone (src/read/data.ts): a paper's state from its read, its
// read's item in a worktree, its worktree and what the tab asked; its press with the venue the venue watch found, the
// search, the collections under one, the flags, Math's chapters and counts, the links out of the page and the views'
// addresses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chapterDir, chapterName, chaptersOf, components, descendants, docHref, FLAGS, folderCounts, libraryHref, libraryThere, mathHref, obsidianLink, paperLink, paperSearch,
  ownDoi, paperState, press, readHref, readItem, readWorktree, restPath, STATE_WORDS, takerName, webLink, worktreeName,
} from '../../../src/read/data.ts';
import type { Paper, PaperRead } from '../../../src/read/types.ts';

const read = (more: Partial<PaperRead> = {}): PaperRead => ({ path: 'a2025.md', citekey: 'a2025', core_components: '', ai_score: 0, code_url: '', project_url: '', contents: 'empty', ...more });
const paper = (more: Partial<Paper> = {}): Paper => ({
  key: 'ABCD1234', citekey: 'a2025', type: 'journalArticle', title: 'Depth Pro', authors: ['Aleksei Bochkovskii'], year: '2025', date: '', venue: '', doi: '', arxiv: '',
  url: '', collections: [], added: '', pdf: 'PDF00001', reads: 1, read: read(), watch: null, ...more,
});

test('a paper\'s state: In review and Sent back from its read\'s item, Being written with its worktree, Asked for from the tab, else Has note, Empty note or No note', () => {
  const filled = paper({ read: read({ contents: 'filled' }) });
  assert.equal(paperState(paper()), 'empty');
  assert.equal(paperState(filled), 'read');
  assert.equal(paperState(paper({ read: null })), 'no_note');
  assert.equal(paperState(filled, { state: 'needs_review' }), 'review');
  assert.equal(paperState(paper(), { state: 'commented' }), 'sent_back');
  assert.equal(paperState(filled, { state: 'approved' }), 'read');
  assert.equal(paperState(paper(), undefined, false, true), 'asked');
  assert.equal(paperState(filled, undefined, false, true), 'asked', 'a new note asked for: asked, though it has one');
  assert.equal(paperState(paper(), undefined, true, true), 'reading', 'its worktree is there: being read');
  assert.equal(paperState(filled, { state: 'approved' }, true), 'reading', 'read again: being read until the new read is in review');
  assert.equal(paperState(paper(), { state: 'needs_review' }, true, true), 'review');
  assert.deepEqual(Object.values(STATE_WORDS), ['No note', 'Asked for', 'Being written', 'In review', 'Sent back', 'Empty note', 'Has note']);
  assert.equal(takerName('library/j-12'), 'j-12');
  assert.equal(takerName('cc'), 'cc');
});

test('a paper\'s worktree and its read\'s item: by its citekey, in a race by the type after it', () => {
  const worktrees = [{ name: 'read-a2025-cx' }, { name: 'read-a20251' }, { name: 'read-b_2024-x' }, { name: 'learn-a2025' }];
  assert.equal(readWorktree('a2025', worktrees), 'read-a2025-cx');
  assert.equal(readWorktree('a2025', [{ name: 'read-a2025' }, ...worktrees]), 'read-a2025');
  assert.equal(readWorktree('a2025', [{ name: 'read-a2025-old' }]), '', 'another ending is no read of it');
  assert.equal(readWorktree('', [{ name: 'read-' }]), '', 'no citekey, no worktree');
  assert.equal(readWorktree('müller:2024', [{ name: 'read-m-ller-2024' }]), 'read-m-ller-2024', 'a character a worktree\'s name cannot hold is written -');
  assert.equal(worktreeName('a b/c.d_e-f'), 'a-b-c.d_e-f');
  const items = [
    { item: ':openspec/papers/a2025.md', state: 'needs_review' as const },
    { item: 'read-a2025:openspec/papers/a2025.md', state: 'approved' as const },
    { item: 'read-a2025-cx:openspec/papers/a2025.md', state: 'commented' as const },
    { item: 'read-b:openspec/papers/xa2025.md', state: 'needs_review' as const },
  ];
  assert.equal(readItem('a2025', items)?.item, 'read-a2025-cx:openspec/papers/a2025.md', 'the one that waits or was sent back, in a worktree');
  assert.equal(readItem('', items), undefined);
  assert.equal(readItem('xa2025', items)?.item, 'read-b:openspec/papers/xa2025.md');
});

test('the press: the venue the watch found for an arXiv paper, else Zotero\'s venue, else arXiv', () => {
  const watch = { state: 'watch', venue: 'NeurIPS', year: 2017, source: 'dblp', found_at: '', gone: false };
  assert.deepEqual(press(paper({ arxiv: '1706.03762', venue: 'arXiv', watch })), { name: 'NeurIPS 2017', title: 'arXiv on Zotero; venue found by the venue watch (dblp)' });
  assert.deepEqual(press(paper({ arxiv: '1706.03762', venue: 'CVPR', watch })), { name: 'CVPR' }, 'a venue of its own wins');
  assert.deepEqual(press(paper({ arxiv: '1706.03762', watch: { ...watch, gone: true } })), { name: 'arXiv' });
  assert.deepEqual(press(paper({ venue: '' })), { name: '' });
});

test('the search holds every word, over title, authors, venue, press, year and citekey', () => {
  const p = paper({ arxiv: '1', watch: { state: '', venue: 'ICLR', year: '2026', source: '', found_at: '', gone: false } });
  for (const q of ['depth', 'BOCHKOVSKII pro', 'iclr', '2025', 'a2025', '  ']) assert.ok(paperSearch(p, q), q);
  assert.ok(!paperSearch(p, 'depth cvpr'));
});

test('the collections under one; the flags; the core components; whether the library project is there', () => {
  const cs = [{ key: 'A', parent: '' }, { key: 'B', parent: 'A' }, { key: 'C', parent: 'B' }, { key: 'D', parent: '' }].map((c) => ({ ...c, name: c.key, path: c.key, items: 0, total: 0 }));
  assert.deepEqual([...descendants('A', cs)].sort(), ['A', 'B', 'C']);
  assert.deepEqual([...descendants('', cs)], []);
  const has = (p: Paper) => FLAGS.filter((f) => f.has(p)).map((f) => f.key);
  assert.deepEqual(has(paper({ pdf: '', citekey: '', read: null, reads: 0 })), ['pdf', 'citekey', 'read']);
  assert.deepEqual(has(paper({ reads: 2, read: read({ contents: 'bad' }) })), ['reads', 'contents']);
  assert.deepEqual(FLAGS.map((f) => f.label), ['No PDF', 'No citekey', 'No note', 'Two or more notes', 'Broken section marks']);
  assert.equal(ownDoi({ doi: '10.48550/arXiv.2406.03877', arxiv: '2406.03877' }), '', 'an arXiv DOI says the number again');
  assert.equal(ownDoi({ doi: '10.1109/CVPR.2024.1', arxiv: '2406.03877' }), '10.1109/CVPR.2024.1');
  assert.deepEqual(components('- Depth network\n\n* Focal head\n  plain  '), ['Depth network', 'Focal head', 'plain']);
  assert.equal(libraryThere([{ id: 'dev', there: true }, { id: 'library', there: true }]), true);
  assert.equal(libraryThere([{ id: 'library', there: false }]), false, 'a project whose folder is gone');
  assert.equal(libraryThere([{ id: 'lessons', there: true }]), false);
});

test('Math\'s chapters and the counts of its folders', () => {
  const tree = { files: ['math/topics.md', 'math/A/x.md', 'math/A/B/y.md', 'math/A/B/pic.png', 'math/top.md'].map((path) => ({ path, size: 1, modified_at: '' })) };
  assert.deepEqual(chaptersOf(tree).map((f) => f.path), ['math/A/x.md', 'math/A/B/y.md', 'math/top.md']);
  assert.deepEqual([...folderCounts(tree)], [['math/A', 2], ['math/A/B', 1]]);
  assert.equal(chapterDir('math/A/x.md'), 'math/A');
  assert.equal(chapterName('math/A/3D Gaussian Splatting.md'), '3D Gaussian Splatting');
});

test('the links out of the page and the views\' addresses', () => {
  assert.equal(obsidianLink('00-brain', '02-papers/library/3DV.md'), 'obsidian://open?vault=00-brain&file=02-papers%2Flibrary%2F3DV');
  assert.equal(docHref('math/A/3D Gaussian Splatting.md'), '#/p/library/i/%3Aopenspec%2Fmath%2FA%2F3D%20Gaussian%20Splatting.md', 'a merged file of the library project');
  assert.equal(readHref({ path: 'a2025.md' }), '#/p/library/i/%3Aopenspec%2Fpapers%2Fa2025.md');
  assert.equal(obsidianLink('', 'x.md'), '');
  assert.equal(paperLink({ key: 'ABCD1234', pdf: 'PDF00001' }), 'zotero://open-pdf/library/items/PDF00001');
  assert.equal(paperLink({ key: 'ABCD1234', pdf: '' }), 'zotero://select/library/items/ABCD1234');
  assert.equal(webLink('https://github.com/x'), 'https://github.com/x');
  assert.equal(webLink('javascript:alert(1)'), '');
  assert.equal(libraryHref(new URLSearchParams('q=depth'), 'ABCD1234'), '#/read/library/ABCD1234?q=depth');
  assert.equal(libraryHref(), '#/read/library');
  assert.equal(mathHref('math/A', new URLSearchParams('q=x&dir=old')), '#/read/math?q=x&dir=math%2FA');
  assert.equal(mathHref('', new URLSearchParams('dir=old')), '#/read/math');
  assert.equal(restPath('learn/rl%20%26%20control/03-%C3%89lan.md'), 'learn/rl & control/03-Élan.md');
  for (const bad of ['learn/%2E%2E/x.md', 'learn/bad%2Fname.md', 'learn/%E0.md', 'learn//x', '.hidden']) assert.equal(restPath(bad), null, bad);
  assert.equal(restPath(undefined), '');
});
