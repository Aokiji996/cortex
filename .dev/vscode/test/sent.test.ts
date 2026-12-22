// The words of what waits to be sent and of what a Send carried.
import { describe, expect, it } from 'vitest';
import type { Sent } from '../src/review/model.ts';
import { sentWords, stayWords, waitingWords } from '../src/review/sent.ts';

const sent = (over: Partial<Sent>): Sent => ({ asked: true, comments: 0, files: 0, rejects: 0, explains: 0, approves: 0, approvals: 0, left: [], ...over });

describe('the words of the Send', () => {
  it('count what waits to be sent, as the view says it', () => {
    expect(waitingWords({ comments: 3, rejects: 1, files: 3, approvals: 2 })).toBe('3 comments, 1 reject, 2 approvals');
    expect(waitingWords({ comments: 1, rejects: 0, files: 1, approvals: 0 })).toBe('1 comment');
    expect(waitingWords({ comments: 0, rejects: 2, files: 2, approvals: 1 })).toBe('2 rejects, 1 approval');
    expect(waitingWords({ comments: 0, rejects: 0, files: 0, approvals: 0 })).toBe('');
  });

  it('say what a Send carried, the kinds of its comments in brackets, and who it reaches', () => {
    const told = 'Its holder, cx, is told once.';
    expect(sentWords('the code review of calib', sent({ comments: 4, files: 3, rejects: 1, explains: 1, approvals: 4 }), told)).toBe(
      'Sent to the code review of calib: 4 comments on 3 files (1 reject, 1 explain) and 4 approvals. Its holder, cx, is told once.',
    );
    expect(sentWords('the code review of w1', sent({ comments: 2, files: 1 }), told)).toBe('Sent to the code review of w1: 2 comments on 1 file. Its holder, cx, is told once.');
    expect(sentWords('the code review of w1', sent({ approvals: 1 }), told)).toBe('Sent to the code review of w1: 1 approval. Its holder, cx, is told once.');
    expect(sentWords('the code review of w1', sent({ comments: 3, files: 2, approves: 2, explains: 1 }), 'No agent holds it: what you sent waits for the one that takes it.')).toBe(
      'Sent to the code review of w1: 3 comments on 2 files (1 explain, 2 passages approved). No agent holds it: what you sent waits for the one that takes it.',
    );
  });

  it('say what stays not sent after a refusal', () => {
    expect(stayWords({ comments: 3, rejects: 1, files: 3, approvals: 4 })).toBe('Nothing was sent: your 4 comments on 3 files and 4 approvals stay not sent.');
    expect(stayWords({ comments: 1, rejects: 0, files: 1, approvals: 0 })).toBe('Nothing was sent: your 1 comment on 1 file stays not sent.');
    expect(stayWords({ comments: 0, rejects: 0, files: 0, approvals: 1 })).toBe('Nothing was sent: your 1 approval stays not sent.');
    expect(stayWords({ comments: 2, rejects: 0, files: 2, approvals: 0 })).toBe('Nothing was sent: your 2 comments on 2 files stay not sent.');
    expect(stayWords({ comments: 0, rejects: 0, files: 0, approvals: 0 })).toBe('Nothing was sent.');
  });
});
