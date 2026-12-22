// The walk: one run through the page's kept features in master's order, on one hub and one page from
// start to end, saying at each step what master sees: the inbox, a project in the side menu and on
// its own page with its worktrees and a race, a worktree's page with a question answered in place,
// the review of a doc changed since its approval, a deletion, a picture, evidence, comments and an
// approval held until the Send, what each worktree's holder then reads, the paper's PDF and a
// section beside it, the away switch, the keys, and "things done" with I know. A feature's every case
// is in its own test file; the walk shows that they hold together. Last, a reader that connects
// after the walk (a new tab, a new stream) reads the same as the page that was there all along.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { closeChrome, doc, flat, Hub, itemAt, open, selectWords, sideTree, unfoldDirs, until, type Opened, type StandIn } from '../harness.ts';
import { chart } from '../fixtures/pictures.ts';
import { pdfOf } from '../sample.ts';

const P = 'vggt_any', PAPER = 'depth-paper', CC = 'add-head-cc', CX = 'add-head-cx', CAL = 'calib';
const PROPOSAL = doc(CC, 'changes/add-head/proposal.md'), PLAN = doc(CC, 'changes/add-head/plan.md'), OLD = doc(CC, 'changes/add-head/old-plan.md');
const PIC = doc(CC, 'changes/add-head/fig/loss.png'), FINDING = doc(CC, 'changes/add-head/findings/indoor-error.md');
const RIVAL = doc(CX, 'changes/add-head/proposal.md'), CALIB = doc(CAL, 'changes/calib/proposal.md'), SPEC = 'specs/data/data.md';
const TEX = doc('paper', 'changes/paper/sections/02-method.tex'), MAIN_TEX = doc('paper', 'changes/paper/main.tex'), MAIN_PDF = doc('paper', 'changes/paper/main.pdf');
const SECTION = ['We train a depth network on the indoor split', 'with the scale invariant loss of the earlier work', 'and report the relative error on every room.'];
const paper = (epochs: string) => pdfOf([['Depth from fisheye', 'A paper on indoor depth.'], ['2 Method', ...SECTION], ['3 Results', `The encoder is frozen for the first ${epochs} epochs.`]]);

let h: Hub, cc: StandIn, cx: StandIn, ag: StandIn;
const inboxSec = (id: string) => `.view[aria-label="Inbox"] .inbox-sec[data-sec="${id}"]`;
const side = (project: string) => `.side .proj-branch[data-project="${project}"]`;
const card = (wt: string) => `.wt-card[data-worktree="${wt}"]`;
const approve = async (project: string, item: string) => h.http('POST', `/v1/projects/${project}/approve`, { item, hash: await h.hash(project, item) });
const stateOf = async (project: string, item: string) => (await h.item(project, item))?.state;
const worktree = async (name: string) => (await h.worktrees(P)).find((w) => w.name === name);

/** What a tab of the page shows of what needs master: the title, the side menu's count, the inbox's head, sections and
 *  rows, what waits to be sent, and the away switch. */
async function sight(page: Page): Promise<Record<string, unknown>> {
  return {
    title: await page.title(),
    side: flat(await page.locator('.side .needs-link .need').textContent()),
    count: flat(await page.locator('.view[aria-label="Inbox"] .inbox-count').textContent()),
    sections: (await page.locator('.view[aria-label="Inbox"] .inbox-sec .list-head').allTextContents()).map(flat),
    rows: await page.locator('.view[aria-label="Inbox"] .inbox-sec .row').evaluateAll((rs) => rs.map((r) => { const d = (r as HTMLElement).dataset; return `${d.type ?? ''}:${d.item ?? d.worktree ?? d.id ?? ''}`; })),
    send: await page.locator('.topbar .send').getAttribute('data-count'),
    away: await page.locator('#awaySwitch').getAttribute('aria-checked'),
  };
}

before(async () => {
  h = await Hub.start();
  h.project(P, { priority: 3 });
  h.project(PAPER);
  h.write(P, doc('', SPEC), '# Data\n\nThe splits.\n');      // what is merged: every worktree starts from it
  cc = await h.agent(P, CC, 'cc');
  cx = await h.agent(P, CX, 'cx');
  ag = await h.agent(P, CAL, 'ag');
  // a doc approved and changed since; a picture approved and drawn again; a doc approved and deleted
  h.write(P, PLAN, '# Plan\n\nTrain on the indoor split.\n\nReport the relative error.\n');
  h.write(P, PIC, chart(0.4));
  h.write(P, OLD, '# The old plan\n\nSuperseded.\n');
  for (const item of [PLAN, PIC, OLD]) { await cc.review(item); await approve(P, item); }
  await h.http('POST', `/v1/projects/${P}/send`, {});      // the three approvals are told and read: nothing waits for the Send
  await cc.read();
  h.write(P, PLAN, '# Plan\n\nTrain on the indoor and the night split.\n\nReport the relative error.\n');
  await cc.review(PLAN);
  h.write(P, PIC, chart(0.8));
  await cc.review(PIC);
  h.fake.remove(P, OLD);
  // a race: two worktrees hold the change add-head, one agent each; a finding (evidence); code; a question
  h.write(P, PROPOSAL, '# Add a head\n\nClaude\'s take.\n\nThe goal.\n');
  await cc.review(PROPOSAL);
  h.write(P, RIVAL, '# Add a head\n\nCodex\'s take.\n');
  await cx.review(RIVAL);
  h.write(P, FINDING, '# The indoor error\n\nIt fell by a third.\n');
  for (const f of ['src/model.py', 'src/train.py']) { h.write(P, `${CC}:${f}`, `# ${f}\n`); await cc.review(f); }
  await cc.ask({ question: 'Which loss do we report first?', options: [{ label: 'L1', detail: 'The table opens with L1.' }, { label: 'Scale-invariant', detail: 'The table opens with SI.' }] });
  h.write(P, CALIB, '# Calibrate the rig\n');
  await ag.review(CALIB);
  // the paper, a project of its own: its section, and its whole PDF approved and built again
  const writer = await h.agent(PAPER, 'paper', 'cc');
  h.write(PAPER, MAIN_TEX, '\\documentclass{article}\n\\begin{document}\n\\input{sections/02-method}\n\\end{document}\n');
  h.write(PAPER, TEX, ['\\section{Method}', ...SECTION].join('\n') + '\n');
  h.write(PAPER, MAIN_PDF, paper('five'));
  await writer.review(MAIN_PDF);
  await approve(PAPER, MAIN_PDF);
  await h.http('POST', `/v1/projects/${PAPER}/send`, {});
  await writer.read();
  h.write(PAPER, MAIN_PDF, paper('ten'));
  for (const item of [MAIN_PDF, TEX, MAIN_TEX]) await writer.review(item);
});
after(async () => { await closeChrome(); await h.stop(); });

test('the walk: every kept part of the page in master\'s order, and a reader that connects after reads the same', async (t) => {
  const o: Opened = await open(h, '#/inbox');
  const page = o.page;
  const step = async (name: string, run: () => Promise<void>) => {
    const began = Date.now();
    try { await run(); } catch (err) { (err as Error).message = `${name}: ${(err as Error).message}`; throw err; }
    if (Date.now() - began > 8000) t.diagnostic(`slow (${Math.round((Date.now() - began) / 1000)} s): ${name}`);
  };
  const toast = (words: string) => page.locator('.toast', { hasText: words }).first().waitFor();
  const bar = async () => flat(await page.locator('.topbar .send .send-count').textContent().catch(() => ''));
  const here = () => page.evaluate(() => decodeURIComponent(location.hash));
  const shows = (item: string, project = P) => until(async () => (await here()) === decodeURIComponent(itemAt(project, item)), `the page shows ${item}`);
  try {
    await step('the inbox: in sections, the higher project first, counted in the side menu and the title', async () => {
      await page.locator(`${inboxSec('review')} .row`).first().waitFor();
      await until(async () => (await page.title()) === '(11) Cortex', 'the title counts them all');
      assert.equal(flat(await page.locator('.side .needs-link .need').textContent()), '11');
      assert.equal(flat(await page.locator('.view[aria-label="Inbox"] .inbox-count').textContent()), '11 things need you');
      assert.equal(flat(await page.locator('.view[aria-label="Inbox"] .crumb').textContent()), 'Inboxover 2 projects');
      assert.deepEqual((await page.locator('.view[aria-label="Inbox"] .inbox-sec .list-head').allTextContents()).map(flat), ['Questions · 1', 'To review · 10']);
      // master's priority orders it: the seven rows of vggt_any before the paper's three
      assert.deepEqual(await page.locator(`${inboxSec('review')} .row`).evaluateAll((rs) => rs.map((r) => (r as HTMLElement).dataset.project)), [...Array(7).fill(P), ...Array(3).fill(PAPER)]);
      assert.match(flat(await page.locator(`${inboxSec('review')} .row[data-item="${PLAN}"] .sub`).textContent()), /^vggt_any · add-head-cc · Markdown · by Claude Code · Changed since you approved it · /);
      assert.match(flat(await page.locator(`${inboxSec('review')} .row[data-item="${OLD}"] .sub`).textContent()), /Deleted · waits for you/);
      // a worktree's code is one row, a link that opens VS Code on its folder; evidence is read, not decided on, and waits nowhere
      const code = page.locator(`${inboxSec('review')} .row[data-type="code"]`);
      assert.equal(await code.count(), 1);
      assert.equal(flat(await code.locator('.nm').textContent()), 'add-head-cc · 2 code files');
      const folder = (await worktree(CC)).path;
      await until(async () => (await code.getAttribute('href')) === `vscode://file${folder}`, 'the row opens VS Code on the worktree\'s folder, once the hub answered it');
      assert.equal(await page.locator(`${inboxSec('review')} .row[data-item="${FINDING}"]`).count(), 0);
    });

    await step('the side menu: a project unfolds into its worktrees and its merged docs, every folder folded until master unfolds it', async () => {
      await page.locator(`${side(P)} .proj-fold`).click();
      await page.locator(`${side(P)} .ft-wt[data-worktree="${CAL}"]`).waitFor();
      assert.deepEqual(await page.locator(`${side(P)} .ft-wt`).evaluateAll((els) => els.map((x) => `${x.getAttribute('data-worktree')}:${x.querySelector('.wt-holder')?.textContent}`)),
        [`${CC}:cc`, `${CX}:cx`, `${CAL}:ag`], 'each worktree with the type of the agent that holds it');
      assert.equal(flat(await page.locator(`${side(P)} .ft-wt[data-worktree="${CC}"] .wait`).textContent()), '6');
      assert.equal(await page.locator(`${side(P)} .ft-wt[data-worktree="${CC}"] .problem`).count(), 1, 'the question asked from it');
      assert.equal(await page.locator(`${side(P)} .ft-file`).count(), 0, 'folded: no file is drawn');
      await unfoldDirs(page, P, CC);
      await page.locator(`${sideTree(P, CC)} .ft-folder[data-path="specs"]`).waitFor();
      assert.deepEqual(await page.locator(`${sideTree(P, CC)} .ft-folder`).evaluateAll((els) => els.map((x) => x.getAttribute('data-path'))), ['changes', 'specs'], 'changes first, and only the top folders');
      assert.equal(flat(await page.locator(`${sideTree(P, CC)} .ft-code`).textContent()), 'vscode2', 'the worktree\'s one code review after its tree');
      await unfoldDirs(page, P, CC, 'changes', 'changes/add-head');
      assert.deepEqual(await page.locator(`${sideTree(P, CC)} .ft-file`).evaluateAll((els) => els.map((x) => `${x.getAttribute('data-path')!.split('/').pop()}:${x.getAttribute('data-mark')}`)),
        ['proposal.md:review', 'old-plan.md:review', 'plan.md:review'], 'the files in review with their marks, proposal.md first');
      await unfoldDirs(page, P, '', 'specs');
      assert.equal(await page.locator(`${sideTree(P, '')} .ft-page[data-spec="data"]`).count(), 1, 'in the merged docs a module of specs/ is a page row');
    });

    await step('a project\'s page: its priority, its worktrees, the race side by side under the change they share', async () => {
      await page.locator(`${side(P)} .proj-open`).click();
      const view = page.locator(`.view[aria-label="Project ${P}"]`);
      await view.locator(card(CAL)).waitFor();
      assert.equal(await view.locator('.prio-wrap[data-prio="project"] input').inputValue(), '3');
      assert.equal(flat(await view.locator('.worktrees .list-head').first().textContent()), 'Worktrees · 3');
      assert.equal(await view.locator('.crumb .problem').getAttribute('data-problems'), '1');
      const race = view.locator('.worktrees .race');
      assert.equal(await race.getAttribute('data-race'), 'add-head');
      assert.deepEqual(await race.locator('.wt-card').evaluateAll((els) => els.map((x) => x.getAttribute('data-worktree'))), [CC, CX]);
      const tops = await race.locator('.wt-card').evaluateAll((els) => els.map((x) => Math.round(x.getBoundingClientRect().top)));
      assert.equal(tops[0], tops[1], 'the race\'s cards stand on one row');
      assert.deepEqual(await race.locator(`${card(CC)} .wt-files a`).evaluateAll((els) => els.map((x) => `${x.textContent}:${x.getAttribute('data-mark')}`)),
        ['fig/loss.png:review', 'old-plan.md:review', 'plan.md:review', 'proposal.md:review']);
      assert.deepEqual(await race.locator(`${card(CX)} .wt-files a`).evaluateAll((els) => els.map((x) => `${x.textContent}:${x.getAttribute('data-mark')}`)), ['proposal.md:review']);
      assert.deepEqual(await view.locator('.wt-single .wt-card').evaluateAll((els) => els.map((x) => x.getAttribute('data-worktree'))), [CAL]);
      assert.match(flat(await view.locator(`${card(CAL)} .wt-holder-line`).textContent()), /^ag Antigravity/);
    });

    await step('a worktree\'s page: its holder, what needs master, and a question answered in place', async () => {
      await page.locator(`${card(CC)} a.row-open`).click();
      const view = page.locator(`.wt-view[data-worktree="${CC}"]`);
      await view.locator('.wt-head').waitFor();
      assert.match(flat(await view.locator('.wt-holder-pill').textContent()), /^Held by Claude Code · since /);
      assert.match(flat(await view.locator('.wt-places').textContent()), /changes add-head$/);
      assert.equal(flat(await view.locator('[data-group="needs"] .list-head').textContent()), 'Needs you · 6');
      await view.locator('.wt-question .opt').first().click();
      await view.locator('.wt-question button', { hasText: 'Answer' }).click();
      await toast('The answer was sent.');
      await view.locator('.wt-answered').waitFor();
      assert.match(flat(await view.locator('.wt-answered').textContent()), /Which loss do we report first\?You answered L1 .* its holder has not read it yet/);
      assert.match(flat(await view.locator('.wt-unread-line').textContent()), /^1 thing you sent is not read by Claude Code yet/);
      assert.equal(flat(await view.locator('[data-group="needs"] .list-head').textContent()), 'Needs you · 5');
      await until(async () => (await page.title()) === '(10) Cortex', 'the question left the count');
    });

    await step('a doc changed since the approval: its changes in place, counted in the head', async () => {
      await page.locator(`.wt-view [data-group="needs"] .row[data-item="${PLAN}"] a.row-open`).click();
      await page.locator(`.review[data-item="${PLAN}"][data-ready] .doc-body`).waitFor();
      await until(async () => /^1 change since your approval$/.test(flat(await page.locator('.diffbox .dfn').textContent().catch(() => ''))), 'the head counts the change');
      assert.match(flat(await page.locator('.review .doc-body ins').first().textContent()), /night/);
      assert.equal(flat(await page.locator('.review .pill.fact[data-fact="changed"]').textContent()), 'Changed since you approved it');
      assert.equal(await page.locator('.review .crumb a.crumb-wt').getAttribute('href'), `#/p/${P}/w/${CC}`);
      assert.equal(flat(await page.locator('.review .filenav-at').textContent()), '3 / 6', 'its place among the files of its worktree\'s tree');
    });

    await step('[ and ] walk the worktree\'s files: a deletion waits for master, a picture is compared with the one approved, evidence is read and not decided on', async () => {
      await page.keyboard.press('[');
      await shows(OLD);
      await page.locator('.review[data-ready] .line-gone').waitFor();
      assert.match(flat(await page.locator('.line-gone').textContent()), /^changes\/add-head\/old-plan\.md was deleted from the worktree\./);
      assert.equal(flat(await page.locator('.pill.said[data-said="gone"]').textContent()), 'Deleted · waits for you');
      assert.equal(flat(await page.locator('button[data-act="approve"]').textContent()), 'Approve the deletion');
      await page.keyboard.press(']');
      await shows(PLAN);
      await page.keyboard.press(']');
      await shows(PIC);
      await page.locator('.review[data-ready] .pic-modes').waitFor();
      assert.equal(await page.locator('.pic-modes button[data-mode][aria-pressed="true"]').textContent(), 'Swipe');
      await page.keyboard.press(']');
      await shows(FINDING);
      await page.locator('.review[data-ready] .doc-body h1').waitFor();
      assert.equal(flat(await page.locator('.review .pill.fact[data-fact="evidence"]').textContent()), 'Read, not decided on');
      assert.equal(await page.locator('button[data-act="approve"], button[data-act="reject"]').count(), 0);
    });

    await step('comments and an approval wait for the Send; s sends them in one go', async () => {
      await page.goto(`${h.url}/${itemAt(P, PROPOSAL)}`);
      await page.locator('.review[data-ready] .doc-body').waitFor();
      await page.locator('.margin-head button', { hasText: 'Comment on the whole doc' }).click();
      await page.locator('.composer textarea').fill('Say which camera.');
      await page.locator('.composer button', { hasText: 'Add' }).click();
      await until(async () => (await bar()).startsWith(`1 comment waiting in ${P}`), 'the bar counts the comment');
      assert.equal(await stateOf(P, PROPOSAL), 'needs_review', 'nothing reached the hub');
      // on selected words: Comment, Explain and Approve; Explain with no words asks for the passage to be explained
      await selectWords(page, '.review .doc-body', 'The', 'goal.');
      await page.locator('.sel-menu').waitFor();
      assert.deepEqual((await page.locator('.sel-menu button').allTextContents()).map(flat), ['Comment', 'Explain', 'Approve']);
      await page.locator('.sel-menu button', { hasText: 'Explain' }).click();
      await page.locator('.composer button', { hasText: 'Add' }).click();
      await page.locator('.cmt[data-draft][data-kind="explain"]', { hasText: 'Explain this passage' }).waitFor();
      await until(async () => (await bar()).startsWith(`2 comments waiting in ${P}`), 'the bar counts the passage to explain');
      assert.equal(flat(await page.locator('.review .pill.said').textContent()), '2 comments wait for Send');
      // the other worktree of the race: its proposal is approved with a, final at once and held by the hub
      await page.goto(`${h.url}/${itemAt(P, RIVAL)}`);
      await page.locator(`.review[data-item="${RIVAL}"][data-ready] .doc-body`).waitFor();
      await page.keyboard.press('a');
      await toast('changes/add-head/proposal.md was approved: not sent yet.');
      await shows(CALIB);                                  // the next item of the project that waits: the next worktree's
      await until(async () => (await bar()).startsWith(`2 comments · 1 approval waiting in ${P}`), 'the bar counts them all');
      assert.deepEqual([(await h.item(P, RIVAL)).state, (await h.item(P, RIVAL)).held, (await worktree(CX)).unread], ['approved', true, 0], 'held by the hub: its holder is not told yet');
      await page.keyboard.press('s');
      await toast(`Sent to ${P}: 2 comments, 1 approval.`);
      await until(async () => (await stateOf(P, PROPOSAL)) === 'commented' && (await h.item(P, RIVAL)).held === false, 'the hub has both');
      await until(async () => (await page.locator('.topbar .send').getAttribute('data-count')) === '0', 'nothing waits to be sent');
    });

    await step('u goes up to the project; what master sent stands unread on each worktree until its holder reads it', async () => {
      await page.keyboard.press('u');
      await page.locator(`.wt-view[data-worktree="${CAL}"] .wt-head`).waitFor();
      await page.keyboard.press('u');
      const view = page.locator(`.view[aria-label="Project ${P}"]`);
      await view.locator(`${card(CC)} .wt-unread-line`).waitFor();
      assert.match(flat(await view.locator(`${card(CC)} .wt-unread-line`).textContent()), /^3 things you sent are not read by Claude Code yet · since /);
      assert.match(flat(await view.locator(`${card(CX)} .wt-unread-line`).textContent()), /^1 thing you sent is not read by Codex yet · since /);
      assert.equal(flat(await view.locator(`${card(CC)} .wt-counts`).textContent()), '5 to review, 1 commented');
      // each holder's read answers what was sent about its own worktree, once
      const mine = await cc.read();
      assert.deepEqual(mine.comments.map((x: { item: string; comments: { kind: string; text: string }[] }) => [x.item, x.comments.map((c) => [c.kind, c.text])]),
        [[PROPOSAL, [['comment', 'Say which camera.'], ['explain', 'Explain this passage']]]]);
      assert.deepEqual([mine.approved, mine.answers.map((x: { labels: string[] }) => x.labels), mine.settled], [[], [['L1']], false]);
      assert.deepEqual(await cx.read(), { comments: [], approved: [{ item: RIVAL }], answers: [], settled: true });
      await view.locator(`${card(CC)} .wt-unread-line`).waitFor({ state: 'detached' });
      await view.locator(`${card(CX)} .wt-unread-line`).waitFor({ state: 'detached' });
      assert.equal(flat(await view.locator(`${card(CX)} .wt-settled`).textContent()), 'settled');
      assert.equal(await view.locator('.crumb .problem').count(), 0, 'no question waits any more');
    });

    await step('the paper: its PDF built again says its changes once, with Every change', async () => {
      await page.goto(`${h.url}/${itemAt(PAPER, MAIN_PDF)}`);
      await page.locator('.review[data-ready] .pdf-wrap[data-cmp="done"]').waitFor({ timeout: 20000 });
      assert.equal(flat(await page.locator('.diffbox .dfn').textContent()), '1 change since your approval');
      assert.equal(await page.locator('.pdf-line, .pdf-label').count(), 0, 'no line under the bar, no label above a page');
      assert.equal(await page.locator('.pdf-sheet[data-df="changed"]').count(), 1);
      const more = page.locator('.pdf-bar .pdf-more');
      assert.match(flat(await more.textContent()), /^Every change/);
      await page.keyboard.press('i');
      await page.locator('.pdf-panel').waitFor();
      await page.keyboard.press('i');
      await page.locator('.pdf-panel').waitFor({ state: 'detached' });
    });

    await step('a section of the paper beside the whole paper\'s PDF, at the section\'s place', async () => {
      await page.goto(`${h.url}/${itemAt(PAPER, TEX)}`);
      const wrap = page.locator('.review[data-ready] .rv-pdf .pdf-wrap');
      await until(async () => (await wrap.getAttribute('data-section').catch(() => null)) === '2-2', 'the section stands on page 2', 20000);
      assert.equal(flat(await page.locator('.rv-pdf .pdf-name').textContent()), 'changes/paper/main.pdf');
      assert.equal(await page.locator('.rv-pdf .pdf-more, .rv-pdf .pdf-label, .rv-pdf .pdf-noplace').count(), 0);
    });

    await step('the away switch and Notify\'s panel', async () => {
      const sw = page.locator('#awaySwitch'), state = page.locator('#awayState');
      assert.equal(await sw.getAttribute('aria-checked'), 'false');
      assert.equal(flat(await state.textContent()), 'off');
      await sw.click();
      await until(async () => (await sw.getAttribute('aria-checked')) === 'true', 'the switch is on');
      assert.equal(h.fake.away.away, true, 'the switch is the hub\'s');
      await until(async () => flat(await state.textContent()) === 'telling you by QQ', 'it says how master is told');
      // a message leaves: the panel says what the last one came to, and offers no Send again
      h.fake.notify = { ...h.fake.notify, last: { at: new Date().toISOString(), result: 'sent' } };
      h.fake.emit('notify.changed');
      await state.click();
      const pop = page.locator('#awayPop');
      assert.match(flat(await pop.locator('.away-says').textContent()), /^On since \d\d:\d\d: the hub tells you by QQ what needs you/);
      await until(async () => /^QQSet up\. The last message reached QQ at \d\d:\d\d\.$/.test(flat(await pop.locator('.away-part[data-part="channel"]').textContent())), 'the last message reached QQ');
      assert.equal(await pop.locator('button').count(), 0, 'no Send again');
      await page.keyboard.press('Escape');
      await pop.waitFor({ state: 'detached' });
    });

    await step('the keys: ? lists them; u goes up from a file to its worktree, to its project, to the inbox', async () => {
      await page.keyboard.press('?');
      await page.locator('.keys[role="dialog"]').waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.keys[role="dialog"]').waitFor({ state: 'detached' });
      await page.keyboard.press('u');
      await page.locator('.wt-view[data-worktree="paper"] .wt-head').waitFor();
      await page.keyboard.press('u');
      await page.locator(`.view[aria-label="Project ${PAPER}"]`).waitFor();
      await page.keyboard.press('u');
      await page.locator('.view[aria-label="Inbox"]').waitFor();
    });

    await step('approved from the inbox and sent, a worktree is settled; its holder says its things are done, with the one button: I know', async () => {
      const row = page.locator(`${inboxSec('review')} .row[data-item="${CALIB}"]`);
      await row.locator('button', { hasText: 'Approve' }).click();
      await row.waitFor({ state: 'detached' });
      await until(async () => (await bar()).startsWith(`1 approval waiting in ${P}`), 'the approval is held for the Send');
      await page.keyboard.press('s');
      await toast(`Sent to ${P}: 1 approval.`);
      assert.deepEqual(await ag.read(), { comments: [], approved: [{ item: CALIB }], answers: [], settled: true });
      await ag.done('The rig is calibrated.\nThe report follows tomorrow.');
      const n = page.locator(`${inboxSec('done')} .row.done-notice[data-project="${P}"]`);
      await n.waitFor();
      assert.equal(flat(await page.locator(`${inboxSec('done')} .list-head`).textContent()), 'Things done · 1');
      assert.equal(flat(await n.locator('.nm').textContent()), 'vggt_any / calib · things done');
      assert.equal(flat(await n.locator('.done-text').textContent()), 'The rig is calibrated. The report follows tomorrow.');
      assert.match(flat(await n.locator('.sub').textContent()), /^Antigravity says · /);
      assert.deepEqual(await n.locator('button').allTextContents(), ['I know']);
      await until(async () => (await page.title()) === '(8) Cortex', 'the notice is counted');
      await n.locator('button[data-act="known"]').click();
      await page.locator(inboxSec('done')).waitFor({ state: 'detached' });
      assert.equal((await h.inbox()).filter((e) => e.type === 'notice').length, 0);
    });

    await step('a reader that connects after the walk reads the same', async () => {
      await until(async () => (await page.title()) === '(7) Cortex', 'seven things still need master');
      const mine = await sight(page);
      assert.deepEqual(mine.sections, ['To review · 7']);
      assert.deepEqual(mine.rows, [`item:${PLAN}`, `item:${PIC}`, `item:${OLD}`, `code:${CC}`, `item:${MAIN_PDF}`, `item:${TEX}`, `item:${MAIN_TEX}`]);
      assert.deepEqual([mine.side, mine.count, mine.send, mine.away], ['7', '7 things need you', '0', 'true']);
      const late = await open(h, '#/inbox');
      try {
        await late.page.locator(`${inboxSec('review')} .row`).first().waitFor();
        await until(async () => JSON.stringify(await sight(late.page)) === JSON.stringify(mine), 'the late reader shows what the first page shows');
        assert.deepEqual(late.trouble, [], 'the late reader met no trouble');
      } finally { await late.close(); }
    });
    assert.deepEqual(o.trouble, [], 'the walk met no trouble');
  } finally { await o.close(); }
});
