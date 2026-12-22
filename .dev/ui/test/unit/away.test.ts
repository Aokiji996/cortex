// The away switch and Notify's state in words (8, 143): the hub's answer read defensively, the
// line beside the switch, the panel's sentence, the channel's line (a missing setting by its name),
// and a row per message that did not leave or may not have arrived. No Send again: a failed message
// is tried again by the hub itself; one that may have arrived, or that QQ holds, never is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awayLine, awaySays, channelName, channelSays, kindWords, messageRow, readNotify, type Notify } from '../../src/away.ts';

const NOW = new Date('2026-12-08T14:20:00').getTime();           // the same day, in this machine's zone
const at = (hm: string) => new Date(`2026-12-08T${hm}:00`).toISOString();      // a moment of today, in this machine's zone
const hm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
/** The hub's answer, as GET /v1/notify gives it. */
const answer = (over: Record<string, unknown> = {}) => ({
  away: true, since: at('14:02'), channel: 'qq', ready: true, missing: '', state: 'ready', last: null, failed: [], unsure: [], ...over,
});
const of = (over: Record<string, unknown> = {}): Notify => readNotify(answer(over));

test('the hub\'s answer is read as it is; a part that is missing or of another shape reads as nothing said', () => {
  const n = of({
    last: { at: at('14:05'), result: 'sent' },
    failed: [{ id: 4, project: 'vggt_any', kinds: ['question', 'review'], since: at('14:03'), at: at('14:07'), tries: 3, reason: 'QQ answered 500', again: at('14:15'), held: false }],
    unsure: [{ id: 5, project: 'mdq', kinds: ['not_picked_up'], at: at('14:06'), tries: 1, reason: 'held for review', again: '', held: true }],
  });
  assert.equal(n.away, true);
  assert.equal(n.channel, 'qq');
  assert.deepEqual(n.last, { at: at('14:05'), result: 'sent' });
  assert.deepEqual(n.failed, [{ project: 'vggt_any', kinds: ['question', 'review'], at: at('14:07'), tries: 3, reason: 'QQ answered 500', again: at('14:15'), held: false }]);
  assert.equal(n.unsure[0]!.held, true);
  assert.deepEqual(n.unsure[0]!.kinds, ['not_picked_up']);
  // an empty or odd answer is a hub that says nothing: off, not ready only when it says so
  const empty = readNotify(null);
  assert.deepEqual(empty, { away: false, since: '', channel: '', ready: true, missing: '', why: '', last: undefined, failed: [], unsure: [] });
  const odd = readNotify({ away: 'yes', since: 7, failed: 'none', unsure: [null, 3, { project: 9, kinds: 'x', tries: -2 }], last: 5, missing: ['QQBOT_APP_ID', 'CLAW_HOOK_TARGET'] });
  assert.equal(odd.away, false);
  assert.equal(odd.since, '');
  assert.deepEqual(odd.failed, []);
  assert.deepEqual(odd.unsure, [{ project: '', kinds: [], at: '', tries: 0, reason: '', again: '', held: false }]);
  assert.equal(odd.last, null);
  assert.equal(odd.missing, 'QQBOT_APP_ID, CLAW_HOOK_TARGET');
  assert.equal(odd.ready, false, 'a setting is missing: not ready');
  // the hub's one line of the channel is why it is not ready when no setting is named
  assert.equal(readNotify({ ready: false, state: 'not ready: no settings folder for a store of its own' }).why, 'not ready: no settings folder for a store of its own');
  assert.equal(readNotify({ ready: true, state: 'ready' }).why, '');
});

test('a channel by its name; what a message carried, in words', () => {
  assert.equal(channelName('qq'), 'QQ');
  assert.equal(channelName('matrix'), 'matrix');
  assert.equal(channelName(''), 'its channel');
  assert.equal(kindWords(['question', 'review']), 'a question and an item to review');
  assert.equal(kindWords(['question', 'question', 'review', 'not_picked_up']), '2 questions, an item to review and what you sent that its holder has not read');
  assert.equal(kindWords(['not_picked_up']), 'what you sent that its holder has not read');
  assert.equal(kindWords(['not_picked_up', 'not_picked_up']), '2 things you sent that their holders have not read');
  assert.equal(kindWords(['review', 'review', 'review']), '3 items to review');
  assert.equal(kindWords(['question']), 'a question');
  assert.equal(kindWords(['later_kind']), 'later_kind', 'a kind the page does not know keeps the hub\'s word');
  assert.equal(kindWords(['later_kind', 'review', 'later_kind']), '2 later_kind and an item to review');
  assert.equal(kindWords([]), 'nothing named');
});

test('beside the switch: off; on and telling; else the worst first', () => {
  assert.deepEqual(awayLine(of({ away: false })), { tone: 'off', words: 'off' });
  assert.deepEqual(awayLine(of()), { tone: 'on', words: 'telling you by QQ' });
  assert.deepEqual(awayLine(of({ ready: false, missing: 'QQBOT_CLIENT_SECRET', failed: [{ project: 'p', kinds: ['question'] }] })), { tone: 'warn', words: 'nothing can be sent' });
  assert.deepEqual(awayLine(of({ failed: [{ project: 'p', kinds: ['question'] }], unsure: [{ project: 'p', kinds: ['review'] }] })), { tone: 'warn', words: '1 message not sent' });
  assert.deepEqual(awayLine(of({ unsure: [{ project: 'p', kinds: ['review'] }, { project: 'q', kinds: ['review'], held: true }] })), { tone: 'warn', words: '2 messages may not have arrived' });
  assert.deepEqual(awayLine(of({ unsure: [{ project: 'q', kinds: ['review'], held: true }] })), { tone: 'warn', words: '1 message held by QQ' });
  assert.deepEqual(awayLine(of({ last: { at: at('14:05'), result: 'failed' } })), { tone: 'warn', words: 'last message failed' });
  assert.deepEqual(awayLine(of({ last: { at: at('14:05'), result: 'sent' } })), { tone: 'on', words: 'telling you by QQ' });
  assert.deepEqual(awayLine(of({ away: false, ready: false, missing: 'QQBOT_APP_ID' })), { tone: 'off', words: 'off' }, 'off says nothing of the channel');
});

test('the panel\'s sentence: off since when, on and telling, on with nothing that can be sent', () => {
  assert.equal(awaySays(of({ away: false }), NOW), `Off since ${hm(at('14:02'))}: nothing is sent. This page shows what needs you.`);
  assert.equal(awaySays(of({ away: false, since: '' }), NOW), 'Off: nothing is sent. This page shows what needs you.');
  assert.equal(awaySays(of(), NOW), `On since ${hm(at('14:02'))}: the hub tells you by QQ what needs you: a question within seconds, the rest after a minute.`);
  assert.equal(awaySays(of({ ready: false, missing: 'QQBOT_APP_ID' }), NOW), `On since ${hm(at('14:02'))}: the hub would tell you by QQ what needs you, but QQ is not ready, so nothing is sent.`);
});

test('the channel\'s line names a missing setting, never a value; else what the last message came to', () => {
  assert.deepEqual(channelSays(of({ ready: false, missing: 'QQBOT_CLIENT_SECRET' }), NOW), { bad: true, words: 'Not ready: QQBOT_CLIENT_SECRET is missing. Nothing can be sent until that is set.' });
  assert.deepEqual(channelSays(of({ away: false, ready: false, missing: 'QQBOT_CLIENT_SECRET' }), NOW), { bad: true, words: 'Not ready: QQBOT_CLIENT_SECRET is missing. Nothing could be sent with Away on.' });
  assert.deepEqual(channelSays(of({ ready: false, missing: '', state: 'not ready: no settings folder for a store of its own' }), NOW),
    { bad: true, words: 'Not ready: no settings folder for a store of its own. Nothing can be sent until that is set.' });
  assert.deepEqual(channelSays(of(), NOW), { bad: false, words: 'Set up. No message was sent yet since the hub started.' });
  assert.deepEqual(channelSays(of({ last: { at: at('14:05'), result: 'sent' } }), NOW), { bad: false, words: `Set up. The last message reached QQ at ${hm(at('14:05'))}.` });
  assert.deepEqual(channelSays(of({ last: { at: at('14:07'), result: 'failed' } }), NOW), { bad: true, words: `Set up. The last message failed at ${hm(at('14:07'))}.` });
  assert.deepEqual(channelSays(of({ last: { at: at('14:07'), result: 'unsure' } }), NOW), { bad: true, words: `Set up. The last message, at ${hm(at('14:07'))}, may not have arrived.` });
  assert.deepEqual(channelSays(of({ last: { at: at('14:07'), result: 'held' } }), NOW), { bad: true, words: `Set up. The last message, at ${hm(at('14:07'))}, is held by QQ for review.` });
  const noLast = readNotify({ away: true, channel: 'qq', ready: true });
  assert.deepEqual(channelSays(noLast, NOW), { bad: false, words: 'Ready to send.' }, 'a hub that says nothing of the last message');
});

test('a row per message: a failed one is tried again by the hub; an unsure or held one is never sent again', () => {
  const n = of({
    failed: [{ project: 'vggt_any', kinds: ['question', 'review'], at: at('14:07'), tries: 3, reason: 'QQ answered 500', again: at('14:15') }],
    unsure: [{ project: 'mdq', kinds: ['not_picked_up'], at: at('14:06'), reason: 'the connection broke' }, { project: 'thesis', kinds: ['review'], at: at('14:09'), held: true, reason: 'code 304023' }],
  });
  const failed = messageRow(n.failed[0]!, false, true, NOW);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.project, 'vggt_any');
  assert.equal(failed.what, 'a question and an item to review');
  assert.equal(failed.tried, `Tried 3 times, last at ${hm(at('14:07'))}.`);
  assert.equal(failed.next, `The hub tries again by itself, at ${hm(at('14:15'))}.`);
  assert.equal(failed.reason, 'QQ answered 500');
  assert.equal(messageRow(n.failed[0]!, false, false, NOW).next, 'Nothing is tried while Away is off.');
  assert.equal(messageRow({ ...n.failed[0]!, again: '', tries: 0, at: '' }, false, true, NOW).tried, 'Tried and failed.');
  assert.equal(messageRow({ ...n.failed[0]!, again: '' }, false, true, NOW).next, 'The hub tries again by itself.');
  const unsure = messageRow(n.unsure[0]!, true, true, NOW);
  assert.equal(unsure.state, 'unsure');
  assert.equal(unsure.what, 'what you sent that its holder has not read');
  assert.equal(unsure.tried, `The send broke off before QQ answered, at ${hm(at('14:06'))}: it may or may not have arrived.`);
  assert.equal(unsure.next, 'It is never sent again, so that you are never told twice.');
  const held = messageRow(n.unsure[1]!, true, true, NOW);
  assert.equal(held.state, 'held');
  assert.equal(held.tried, `Held by QQ for review since ${hm(at('14:09'))}: it may arrive once the review passes.`);
  assert.equal(held.next, 'It is never sent again, so that you are never told twice.');
  assert.notEqual(failed.key, unsure.key);
});
