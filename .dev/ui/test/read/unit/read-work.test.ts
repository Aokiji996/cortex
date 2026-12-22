// The rules of the Console and Candidates, without a browser (src/read/work-data.ts, worker-links.ts,
// job-decisions.ts): a card's input from its form and its draft, a range of ticks, a run's counts, where a
// candidate's title leads, why an action on the ticked rows cannot be taken, what a refusal of the service names, the
// filters and addresses, which links of an agent are drawn, and master's decisions kept in the tab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRoute, parseRoute } from '../../../src/route.ts';
import { jobDecisionKey, previewWords, pruneJobDecisions, readJobDecision, saveJobDecision } from '../../../src/read/job-decisions.ts';
import type { Candidate, CandidateBatch, Job, JobField } from '../../../src/read/types.ts';
import { batchCounts, candidateFilters, candidateQuery, candidateRefusals, candidatesHref, candidateTitleLink, cardInput, consoleFilter, consoleHref, fieldValue, inFilter,
  JOB_STATES, jobOpen, readCardDraft, routeJob, selectionReason, taskTitle, tickRange, type CardValues } from '../../../src/read/work-data.ts';
import { readWikiPath, workerLink } from '../../../src/read/worker-links.ts';

const field = (type: string, required = false, options: JobField['options'] = []): JobField => ({ name: type, label: type, type, required, options });
const candidate = (state: Candidate['state'], other: Partial<Candidate> = {}): Candidate => ({
  id: 1, title: 'Depth', authors: [], year: null, venue: '', doi: '', arxiv_id: '', url: '', pdf_url: '', abstract: '', relevance: null, why: '', sources: [],
  state, key: '', library_key: '', import_job: null, variants: [], also: [], ...other,
});

test('a card gives each field type a value and refuses a type it does not know; a required field is asked for', () => {
  const types = ['text', 'long_text', 'choice', 'bool', 'anchors', 'papers'];
  assert.deepEqual(types.map((type) => fieldValue(field(type))), ['', '', '', false, [], []]);
  assert.equal(fieldValue(field('unknown')), undefined);
  assert.equal(cardInput([field('unknown')], {}).reason, 'This page does not know the field type unknown');
  for (const type of types) assert.equal(cardInput([field(type, true)], {}).reason, `Fill in ${type} first.`);
  assert.equal(cardInput([field('text', true)], { text: '   ' }).reason, 'Fill in text first.');
});

test('a card\'s input goes by its fields\' names: texts trimmed, empty texts left out, switches and lists always sent', () => {
  const fields = ['text', 'long_text', 'choice', 'bool', 'anchors', 'papers'].map((type) => field(type));
  const values: CardValues = { text: 'A line', long_text: 'First\nSecond', choice: 'report', bool: true, anchors: ['Depth'], papers: ['ABCDEF01'] };
  assert.deepEqual({ ...cardInput(fields, { ...values, extra: 'Ignored' }).input }, values);
  assert.deepEqual({ ...cardInput(fields, {}).input }, { bool: false, anchors: [], papers: [] });
  assert.deepEqual({ ...cardInput([field('choice', false, ['', 'create'])], {}).input }, { choice: '' }, 'a choice that offers the empty one sends it');
  assert.deepEqual({ ...cardInput(fields, { ...values, text: '  A line ', long_text: ' First\nSecond  ' }).input }, values);
  assert.equal(cardInput([field('anchors', false, [{ name: 'Depth', description: '' }])], { anchors: ['Motion'] }).reason, 'Untick the anchors that are no longer there');
  assert.equal(cardInput([field('papers')], { papers: ['DEPTH'] }, new Set()).reason, 'Remove the papers that are no longer in Zotero');
  assert.equal(cardInput([field('papers')], { papers: ['DEPTH'] }, new Set(['DEPTH'])).reason, '');
  assert.equal(cardInput([field('papers')], { papers: ['DEPTH'] }).reason, '', 'before the library is read no paper is held against it');
});

test('a draft the tab kept is used only when it fits the form\'s fields and their types', () => {
  const fields = ['bool', 'long_text', 'papers'].map((type) => field(type));
  const valid = { values: { bool: false, long_text: 'unfinished', papers: ['DEPTH'] } };
  assert.deepEqual(readCardDraft(JSON.stringify(valid), fields), valid);
  for (const invalid of [null, [], { ...valid, days: ' 7 ', repeating: true }, { ...valid, values: [] }, { ...valid, extra: 1 },
    { ...valid, values: { papers: [1] } }, { ...valid, values: { papers: 'DEPTH' } }, { ...valid, values: { bool: 1 } }, { ...valid, values: { unknown: 'field' } }]) {
    assert.equal(readCardDraft(JSON.stringify(invalid), fields), undefined, JSON.stringify(invalid));
  }
  assert.equal(readCardDraft('{', fields), undefined);
});

test('master\'s decisions on previews are kept by their counts alone, the newest 200, and let go with their tasks', () => {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() { return values.size; },
    key: (i) => [...values.keys()][i] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, item) => { values.set(key, item); },
    removeItem: (key) => { values.delete(key); },
    clear: () => values.clear(),
  };
  const jobs = Array.from({ length: 202 }, (_, id) => ({ id, project: 'library', created_at: '2026-01-01T12:00:00Z' }) as Job);
  const other = { ...jobs[0]!, project: 'other' }, key = jobDecisionKey;
  const kept = () => [...values.keys()].filter((k) => k.startsWith('cortex-ui-job-decision:')).length;
  assert.equal(key(jobs[7]!), 'cortex-ui-job-decision:library:7:2026-01-01T12:00:00Z');
  storage.setItem(key(jobs[0]!), JSON.stringify({ words: 'Approved 3 of 8 rows', preview: [{ id: 'paper', text: 'a row' }] }));
  pruneJobDecisions('library', jobs, storage);
  assert.equal(storage.getItem(key(jobs[0]!)), null, 'an entry that is no pair of counts is let go');
  for (const job of jobs.slice(1)) saveJobDecision(key(job), { approved: 2, total: job.id + 2 }, storage);
  saveJobDecision(key(other), { approved: 0, total: 10 }, storage);
  assert.equal(kept(), 200);
  assert.equal(readJobDecision(key(jobs[2]!), storage), undefined, 'the oldest gave way');
  assert.deepEqual(readJobDecision(key(jobs[3]!), storage), { approved: 2, total: 5 });
  const last = jobs.at(-1)!;
  pruneJobDecisions('library', [last], storage);
  assert.deepEqual(readJobDecision(key(last), storage), { approved: 2, total: 203 });
  assert.deepEqual(readJobDecision(key(other), storage), { approved: 0, total: 10 }, 'another project\'s decisions stay');
  assert.equal(kept(), 2);
  assert.deepEqual([previewWords({ approved: 6, total: 40 }), previewWords({ approved: 0, total: 40 })], ['Approved 6 of 40 rows', 'Dropped']);
});

test('a reader\'s address becomes a link only for the web, a note in Obsidian, an item or PDF in Zotero, or a place of the page', () => {
  const allowed = [
    ['HTTP://example.org', 'HTTP://example.org'], ['https://example.org/a', 'https://example.org/a'],
    ['OBSIdian://OPEN?file=Note%20one&vault=vault', 'Opens in Obsidian: Note one'],
    ['obsidian://open?vault=vault&file=folder%2FNote', 'Opens in Obsidian: folder/Note'],
    ['ZOTERO://SELECT/library/items/ABCD1234', 'Opens in Zotero: ABCD1234'],
    ['zotero://select/groups/42/items/abcD1234', 'Opens in Zotero: abcD1234'],
    ['zotero://open-pdf/library/items/ABCD1234', 'Opens in Zotero: ABCD1234'],
    ['Zotero://OPEN-PDF/library/items/ABCD1234?page=12', 'Opens in Zotero: ABCD1234'],
    ['#/read/library', '#/read/library'],
  ] as const;
  for (const [href, title] of allowed) {
    for (const prefix of ['', ' ', '\t', ' ', '﻿']) assert.deepEqual(workerLink(prefix + href + ' '), { href, title, external: /^http/i.test(href) });
    for (const bad of ['\u0001' + href, '​' + href, href.slice(0, 3) + '\t' + href.slice(3), href + '%00']) assert.deepEqual(workerLink(bad), { address: bad });
  }
  for (const address of [
    'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', 'DATA:text/html,<script>alert(1)</script>', 'FILE:///tmp/note.md', 'vbscript:x', 'custom://note',
    'note.md', '/note.md', '//example.org', 'http:/v1/projects', 'http:javascript:alert(1)', 'https:foo', 'https:\\\\example.org', 'https:///host', 'https://',
    'https://user:pw@evil.example/', 'https://github.com@evil.example/', 'https://example.org/" onmouseover="x', 'https://x\u0000y', 'https://x\ny', 'obsidian://x" onmouseover="x',
    'obsidian://new?vault=vault&name=Pwned&content=overwritten&overwrite=true', 'OBSIDIAN://advanced-uri?vault=vault&commandid=app%3Adelete-file', 'obsidian://shell-commands/?vault=v&execute=example',
    'obsidian://open?vault=v&file=javascript:alert(1)', 'obsidian://open?vault=v&file=%2e%2e%2Fx', 'obsidian://open?vault=v&file=%252e%252e%2Fx', 'obsidian://open?vault=v&file=%2Fx',
    'obsidian://open?vault=v&file=a&file=b', 'obsidian://open?vault=v&file=x&path=y', 'obsidian://open?file=x', 'obsidian://open?vault=v&file=', 'obsidian://open?vault=v&file=a%09b',
    'obsidian://open?vault=v&file=a#foo', 'zotero://plugin/run?x=1', 'zotero://select/library/items/SHORT', 'zotero://select/groups/x/items/ABCD1234',
    'zotero://open-pdf/library/items/ABCD1234?page=2&other=1', 'zotero://open-pdf/library/items/ABCD1234?page=-1',
    'mailto:a@b.c', '#p/demo', '#', '# /x', 'view-source:https://x', 'blob:https://x/1', 'intent://x#Intent;end', 'tel:1',
  ]) {
    for (const leading of ['', ' ', '\t', ' ', '﻿', '​']) assert.deepEqual(workerLink(leading + address), { address: (leading + address).trim() }, address);
  }
  assert.deepEqual(workerLink('MAILTO:a@b.c', 'a@b.c'), { address: '' }, 'a mail address that is its own label is not said twice');
  assert.equal(readWikiPath('05-math/Geometry.md'), '05-math/Geometry');
  for (const unsafe of ['../../outside/secret', '/outside/secret', '05-math/../other', '%2Foutside', '%2e%2e/secret']) assert.equal(readWikiPath(unsafe), undefined, unsafe);
});

test('the six states of a task, which of them are open, the Console\'s filter and a kind\'s title', () => {
  assert.deepEqual(JOB_STATES, { asked: 'Asked for', running: 'Running', waiting: 'Waits for you', done: 'Done', failed: 'Failed', stopped: 'Stopped' });
  assert.deepEqual(Object.keys(JOB_STATES).filter((state) => jobOpen({ state } as Job)), ['asked', 'running', 'waiting']);
  assert.deepEqual(['open', 'waiting', 'ended', 'all', 'other', null].map(consoleFilter), ['open', 'waiting', 'ended', 'all', 'all', 'all']);
  const states = Object.keys(JOB_STATES) as Job['state'][];
  assert.deepEqual(states.filter((state) => inFilter({ state }, 'waiting')), ['waiting']);
  assert.deepEqual(states.filter((state) => inFilter({ state }, 'ended')), ['done', 'failed', 'stopped']);
  assert.equal(states.filter((state) => inFilter({ state }, 'all')).length, 6);
  assert.equal(taskTitle('venue_watch', [{ kind: 'venue_watch', title: 'Check watched venues' }]), 'Check watched venues');
  assert.equal(taskTitle('venue_watch'), 'venue watch', 'before the kinds are read, the kind\'s name in words');
});

test('a run\'s counts say its rows by state and what its reader gave', () => {
  const batch: CandidateBatch = {
    id: 3, job: 4, kind: 'search', at: '2026-12-01T08:00:00Z', filed: true, partial: false, queries: [],
    counts: { rows: 40, new: 31, dropped: 4, imported: 3, in_library: 2, importing: 0 }, given: 58, known: 12, merged: 6,
  };
  assert.deepEqual(batchCounts(batch), { rows: '40 rows: 31 new, 4 dropped, 3 imported, 2 in the library', given: '58 given, 12 known from earlier runs, 6 repeats merged' });
});

test('a candidate\'s title leads to the Library once the library holds it, else to its address, its DOI or its arXiv page', () => {
  const url = 'https://example.org/paper', doi = '10.1000/example', arxiv_id = '2402.01234';
  assert.equal(candidateTitleLink(candidate('new', { url, doi, arxiv_id })), url);
  assert.equal(candidateTitleLink(candidate('new', { doi, arxiv_id })), 'https://doi.org/10.1000/example');
  assert.equal(candidateTitleLink(candidate('new', { arxiv_id })), 'https://arxiv.org/abs/2402.01234');
  assert.equal(candidateTitleLink(candidate('new')), '');
  assert.equal(candidateTitleLink(candidate('new', { url: 'javascript:alert(1)', doi })), 'https://doi.org/10.1000/example');
  assert.equal(candidateTitleLink(candidate('in_library', { url, doi, arxiv_id, library_key: 'ABCD0123' })), '#/read/library/ABCD0123');
  assert.equal(candidateTitleLink(candidate('imported', { key: 'ABCD0123' })), '#/read/library/ABCD0123');
});

test('an action on the ticked rows says why it cannot be taken: mixed states, limits, an import that holds rows, an unknown library', () => {
  const fresh = candidate('new'), dropped = candidate('dropped'), imported = candidate('imported'), held = candidate('new', { import_job: 2 });
  assert.equal(selectionReason('drop', [], 'current'), 'Tick at least one row.');
  assert.equal(selectionReason('drop', [fresh], 'current'), '');
  assert.equal(selectionReason('restore', [dropped], 'unknown'), '');
  assert.equal(selectionReason('import', [fresh], 'current'), '');
  assert.equal(selectionReason('import', [candidate('in_library')], 'current'), '');
  assert.match(selectionReason('restore', [fresh, dropped], 'current'), /only dropped/);
  assert.equal(selectionReason('restore', [fresh], 'current', true), 'This row is not dropped');
  assert.equal(selectionReason('drop', [dropped], 'current', true), 'This row is already dropped.');
  assert.match(selectionReason('drop', [fresh, dropped], 'current'), /already dropped/);
  assert.match(selectionReason('import', [fresh, dropped], 'current'), /Restore them/);
  for (const action of ['drop', 'restore', 'import'] as const) {
    assert.match(selectionReason(action, [fresh, imported, imported, imported], 'current'), /^3 .* imported/);
    assert.match(selectionReason(action, [fresh, held], 'current'), /^1 of the ticked rows is held by an import/);
    assert.equal(selectionReason(action, [held], 'current', true), 'This row is held by an import.');
  }
  assert.match(selectionReason('drop', Array<Candidate>(2001).fill(fresh), 'current'), /^A drop takes up to 2,000 rows/);
  assert.match(selectionReason('import', Array<Candidate>(501).fill(fresh), 'current'), /^An import takes up to 500 rows/);
  assert.match(selectionReason('import', [fresh], 'unknown'), /index is unavailable/);
});

test('a refusal of the papers service names the rows asked, the imports that hold some, and counts each reason', () => {
  assert.deepEqual(candidateRefusals('cannot change candidates: 101 is held by import 4, 102 is held by import 4, 103 is imported, 104 belongs to another project, 105 is dropped', [101, 102, 103, 104, 105, 4]),
    { rows: new Set([101, 102, 103, 104, 105]), imports: [4], imported: 1, held: 2, outside: 1 });
  assert.equal(candidateRefusals('the store is busy', [101]).rows.size, 0);
});

test('a range of ticks runs either way, and an anchor that is not shown ticks the one row', () => {
  const ordered = [2, 6, 8, 11, 15];
  assert.deepEqual(tickRange(ordered, new Set([1]), 11, 6, true), new Set([1, 6, 8, 11]));
  assert.deepEqual(tickRange(ordered, new Set([2, 6, 8, 11, 15]), 6, 11, false), new Set([2, 15]));
  assert.deepEqual(tickRange(ordered, new Set([2]), 8, 100, true), new Set([2, 8]));
  assert.deepEqual(tickRange(ordered, new Set([2]), 8, undefined, true), new Set([2, 8]));
});

test('the filters of Candidates and a task of the Console stand in addresses the page reads back', () => {
  let query = new URLSearchParams();
  query = candidateQuery(query, 'q', 'Ada & Chen');
  query = candidateQuery(query, 'source', 'Mail/Papers');
  query = candidateQuery(query, 'state', 'in_library');
  const at = candidatesHref(query), route = parseRoute(at);
  assert.equal(formatRoute(route), at);
  assert.deepEqual(route.view === 'entry' && [route.entry, candidateFilters(new URLSearchParams(route.query))], ['candidates', { q: 'Ada & Chen', source: 'Mail/Papers', state: 'in_library' }]);
  assert.equal(candidateQuery(query, 'q', '').get('source'), 'Mail/Papers', 'taking one filter away keeps the others');
  assert.equal(candidateFilters(new URLSearchParams('state=unknown')).state, '', 'a state the page does not know is none');
  assert.equal(candidatesHref(), '#/read/candidates');
  const task = parseRoute(consoleHref(12, new URLSearchParams('state=ended')));
  assert.deepEqual(task, { view: 'entry', entry: 'console', rest: '12', query: 'state=ended' });
  assert.deepEqual([consoleHref(), consoleHref(12), consoleHref('')], ['#/read/console', '#/read/console/12', '#/read/console']);
  assert.deepEqual(['12', '0', '012', '12/review', 'no-task', '', undefined, '1e3'].map(routeJob), [12, null, null, null, null, null, null, null]);
});
