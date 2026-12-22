// Runs the fake hub by hand, to try the extension without the hub itself:
//   pnpm fake-hub <repository> [port=46611]
// It makes the project "demo" of that repository (its main checkout); the project's worktrees are
// the ones git lists for it. Then type, one per line:
//   take <worktree> <type>              an agent of that type (cc, cx, ag) takes the worktree: its holder
//   mark <worktree>:<path>              the worktree's holder puts a code file in review
//   unmark <worktree>:<path>            the holder takes it out
//   change <worktree>:<path>            a file changed that no agent marked: it waits for review all the same
//   check <type> <worktree>:<path>      a clean check of the file as it is now, by an agent of another type than the holder's
//   settle <worktree>:<path>            the holder made the change the note on the approval asked for
//   read <worktree>                     the holder read what was sent: nothing of it is unread
//   worktrees                           a worktree was added or removed with git: the list is read again
import readline from 'node:readline';
import { FakeHub } from './fake-hub.ts';

const [repo, port = '46611'] = process.argv.slice(2);
if (!repo) {
  console.error('usage: pnpm fake-hub <repository> [port]');
  process.exit(2);
}
const WORDS = 'type "take <worktree> <type>", "mark <worktree>:<path>", "unmark …", "change …", "check <type> <worktree>:<path>", "settle …", "read <worktree>" or "worktrees"';
const hub = new FakeHub();
hub.addProject('demo', repo);
const url = await hub.start(Number(port));
console.log(`fake hub at ${url}\nset hubReview.url to it, open a worktree of the repository, then ${WORDS}`);

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const [word, a, b] = line.trim().split(/\s+/);
  try {
    if (word === 'take' && a && b) console.log(JSON.stringify(hub.take('demo', a, b, 'by hand')));
    else if (word === 'mark' && a) console.log(JSON.stringify(hub.mark('demo', a)));
    else if (word === 'unmark' && a) {
      hub.unmark('demo', a);
      console.log(`${a} is out of review`);
    } else if (word === 'change' && a) console.log(JSON.stringify(hub.change('demo', a)));
    else if (word === 'check' && a && b) console.log(JSON.stringify(hub.check('demo', a, b)));
    else if (word === 'settle' && a) console.log(JSON.stringify(hub.settle('demo', a)));
    else if (word === 'read' && a) {
      hub.read('demo', a);
      console.log(`the holder of ${a} has read what was sent`);
    } else if (word === 'worktrees') {
      hub.worktreesChanged('demo');
      console.log('the worktrees are listed again');
    } else if (word) console.log(WORDS);
  } catch (err) {
    console.log(String((err as Error).message));
  }
});
