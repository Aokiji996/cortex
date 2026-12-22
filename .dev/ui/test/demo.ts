// npm run demo: the stand-in hub of the tests (test/hub.ts), filled so that every part of the page
// has something to show, to look at in a browser. It prints the address and stops on Ctrl-C. It
// holds everything in memory and never speaks to master's hub.
//
// | Where | What stands there |
// |---|---|
// | `depth` (priority 3) | a race on the change `add-head` (`add-head-cc` held by Claude Code, `add-head-cx` by Codex), each with its proposal and design; `tune-loss` held by Antigravity with a question; `orphan`, which nobody holds, with a comment sent that waits for an agent to take it; the merged specs |
// | `depth` → `add-head-cc` | a doc in review with a formula, a diagram and a picture; one approved and edited (its changes drawn); a picture drawn again; a deleted doc; an experiment's plan with no check; findings (evidence); an outer thing; code for VS Code; an approval held for the Send |
// | `depth` → `add-head-cx` | its own proposal, commented and sent, not read by Codex yet |
// | `paper` | a section's `.tex` approved and edited, reviewed beside the whole paper's PDF; the PDF itself in review, compared with the one approved |
// | `mdq` | things done, in its holder's words, with I know |
// | `gone` | a project whose folder is gone: Forget on the Projects page |
// | The vault | two folders, a note with tasks to tick, a picture |
// | The top bar | Away on; Notify's panel with a message sent and one that failed |
//
// What only this browser can hold is master's to make: select words in a review and add a comment,
// and the top bar counts it as unsent until Send.
import { chart } from './fixtures/pictures.ts';
import { doc, Hub } from './harness.ts';
import { pdfOf, PNG, SAMPLE_DOC } from './sample.ts';

const h = await Hub.start();
const approve = async (project: string, item: string, more: Record<string, unknown> = {}) =>
  h.http('POST', `/v1/projects/${project}/approve`, { item, hash: await h.hash(project, item), ...more });
const send = (project: string, body: Record<string, unknown> = {}) => h.http('POST', `/v1/projects/${project}/send`, body);

// ---- depth: a race, a worktree with a question, a worktree nobody holds, what is merged ----
const P = 'depth', CC = 'add-head-cc', CX = 'add-head-cx';
h.project(P, { priority: 3 });
h.write(P, doc('', 'specs/method/spec.md'), '# Method\n\nOne encoder, one decoder, the scale-invariant loss.\n');
h.write(P, doc('', 'specs/data/spec.md'), '# Data\n\nThe indoor split, 640 by 480.\n');
const cc = await h.agent(P, CC, 'cc'), cx = await h.agent(P, CX, 'cx');
const at = (path: string) => doc(CC, `changes/add-head/${path}`);

h.write(P, at('proposal.md'), SAMPLE_DOC);
h.write(P, at('figure.png'), PNG);
await cc.review(at('proposal.md'));
// a doc approved and sent, then edited: its changes are drawn in place
h.write(P, at('design.md'), '# Design\n\nA second head beside the first.\n\nIt shares the encoder.\n');
await cc.review(at('design.md'));
await approve(P, at('design.md'));
await send(P, { worktree: CC });
await cc.read();
h.write(P, at('design.md'), '# Design\n\nA second head beside the first, for the normals.\n\nIt shares the encoder.\n\nIts loss is weighted by 0.5.\n');
await cc.review(at('design.md'));
// a picture approved, then drawn again
h.write(P, at('figures/absrel.png'), chart(0.45));
await cc.review(at('figures/absrel.png'));
await approve(P, at('figures/absrel.png'));
h.write(P, at('figures/absrel.png'), chart(0.8, [0.3, 0.6]));
await cc.review(at('figures/absrel.png'));
// a doc approved, then deleted: the deletion waits
h.write(P, at('old-plan.md'), '# The old plan\n\nTrain on the outdoor split first.\n');
await cc.review(at('old-plan.md'));
await approve(P, at('old-plan.md'));
h.fake.remove(P, at('old-plan.md'));
// an experiment's plan no agent checked: it waits with "No check stands on it"
h.write(P, doc(CC, 'experiments/freeze-5/plan.md'), '# Freeze 5\n\nFreeze the encoder for five epochs, then train the whole network.\n');
// evidence: read, never decided on
h.write(P, at('findings/indoor-error.md'), '# The indoor error\n\nIt fell by a third once the encoder was frozen.\n');
h.write(P, at('findings/run.log'), 'epoch 30  absrel 0.101\n');
await cc.outer('render', 'https://example.com/render');
for (const f of ['src/model/head.py', 'src/train.py']) { h.write(P, `${CC}:${f}`, `# ${f}\n`); await cc.review(f); }
// an approval held until master's Send
h.write(P, at('tasks.md'), '# Tasks\n\n- [ ] 1.1 Add the head\n- [ ] 1.2 Train it\n');
await cc.review(at('tasks.md'));
await approve(P, at('tasks.md'));

// the other worktree of the race: its proposal commented and sent, not read yet
const other = doc(CX, 'changes/add-head/proposal.md');
h.write(P, other, '# Add a head\n\nA head for the normals, trained after the depth head.\n');
h.write(P, doc(CX, 'changes/add-head/design.md'), '# Design\n\nTwo stages: depth first, then the normals.\n');
await cx.review(other);
await send(P, { worktree: CX, rounds: [{ item: other, hash: await h.hash(P, other), comments: [{ text: 'Say why two stages.' }] }] });

const solo = await h.agent(P, 'tune-loss', 'ag');
h.write(P, doc('tune-loss', 'changes/tune-loss/proposal.md'), '# Tune the loss\n\nL1 against the scale-invariant loss.\n');
await solo.review(doc('tune-loss', 'changes/tune-loss/proposal.md'));
await solo.ask({ question: 'Which loss do we report first?', context: 'Both runs are done.', options: [{ label: 'L1', detail: 'The table opens with L1.' }, { label: 'Scale-invariant', detail: 'The table opens with SI.' }] });
await solo.ask({ question: 'Which datasets?', options: ['NYU', 'ScanNet', 'Replica'].map((label) => ({ label, detail: `Evaluate on ${label}.` })), choose: 'several', least: 1, most: 2 });

const orphan = doc('orphan', 'changes/orphan/proposal.md');
h.write(P, orphan, '# A mask over glass\n\nNobody works on this yet.\n');
await send(P, { worktree: 'orphan', rounds: [{ item: orphan, hash: await h.hash(P, orphan), comments: [{ text: 'Who takes this?' }] }] });

// ---- paper: a section beside the whole paper's PDF ----
const W = 'method', SECTION = `${W}:openspec/changes/method/paper/sections/02-method.tex`, MAIN = `${W}:openspec/changes/method/paper/main.pdf`;
const METHOD = (epochs: string) => [
  ['We train a depth network on the indoor split', 'with the scale invariant loss of the earlier work', 'and report the relative error on every room.'],
  [`The encoder is frozen for the first ${epochs} epochs`, 'then the whole network is trained with a smaller rate', 'until the validation error stops falling.'],
  ['On the night split the error grows by a third', 'mostly on glass walls and mirrors in the rooms', 'which a mask will cover in the next round.'],
];
const sectionOf = (p: string[][]) => ['\\section{Method}', ...p[0]!, '', ...p[1]!, '', ...p[2]!, '', '\\begin{equation}', 'L = \\frac{1}{n}\\sum_i d_i^2', '\\end{equation}'].join('\n') + '\n';
const paperOf = (p: string[][], results = 'falls') => pdfOf([
  ['Depth for indoor scenes', 'Abstract', 'A single network reads the depth of a room from one picture.'],
  ['1 Method', ...p[0]!, ...p[1]!],
  p[2]!,
  ['2 Results', `On the test rooms the relative error ${results} with every epoch.`, 'The table lists each room with its error.'],
]);
h.project('paper', { priority: 2 });
const wp = await h.agent('paper', W, 'cc');
h.write('paper', `${W}:openspec/changes/method/paper/main.tex`, '\\documentclass{article}\n\\begin{document}\n\\input{sections/02-method}\n\\end{document}\n');
h.write('paper', SECTION, sectionOf(METHOD('five')));
h.write('paper', MAIN, paperOf(METHOD('five')));
await wp.review(SECTION);
await wp.review(MAIN);
const beside = await fetch(`${h.url}/v1/projects/paper/file?item=${encodeURIComponent(SECTION)}&compiled=1`, { method: 'HEAD' });
await approve('paper', SECTION, { compiled: beside.headers.get('X-Hub-Hash') });
await approve('paper', MAIN);
await send('paper');
await wp.read();
h.write('paper', SECTION, sectionOf(METHOD('ten')));
h.write('paper', MAIN, paperOf(METHOD('ten'), 'rises'));
await wp.review(SECTION);
await wp.review(MAIN);

// ---- mdq: things done; gone: a project to forget ----
h.project('mdq');
h.write('mdq', doc('report', 'changes/report/proposal.md'), '# The report\n\nThe loss table and the plots.\n');
const m = await h.agent('mdq', 'report', 'cx');
await m.review(doc('report', 'changes/report/proposal.md'));
await approve('mdq', doc('report', 'changes/report/proposal.md'));
await send('mdq');
await m.read();
await m.done('The loss table is in the report.\nThe plots follow with the next run.');
h.project('gone');
h.fake.there('gone', false);

// ---- the vault, and Notify ----
h.fake.note('daily/2026-12-20.md', '# Today\n\n- [ ] Read the proposal of add-head\n- [x] Answer tune-loss\n- [ ] Look at the paper\'s method\n');
h.fake.note('math/Homography.md', '# Homography\n\n$$x\' = Hx$$\n');
h.fake.note('math/figure.png', PNG);
h.fake.away = { away: true, since: h.fake.now() };
h.fake.notify = { ...h.fake.notify, last: { at: h.fake.now(), result: 'sent' },
  failed: [{ project: 'paper', kinds: ['review'], at: h.fake.now(), tries: 2, reason: 'the platform did not answer', again: '' }] };
h.fake.emit('notify.changed');

console.log(`The page: ${h.url}/   (Ctrl-C stops it; nothing is kept)`);
const end = async () => { await h.stop(); process.exit(0); };
process.on('SIGINT', () => void end());
process.on('SIGTERM', () => void end());
setInterval(() => undefined, 1 << 30);
