import { describe, expect, it } from 'vitest';
import { parseReviewUri } from '../src/ui/link.ts';

describe('parseReviewUri', () => {
  it('reads a project and a worktree', () => {
    expect(parseReviewUri('/review', 'project=vggt_any&worktree=compare-losses')).toEqual({ project: 'vggt_any', worktree: 'compare-losses' });
    expect(parseReviewUri('/review', 'worktree=w1.2&project=a-b&hub=http://evil')).toEqual({ project: 'a-b', worktree: 'w1.2' });
  });
  it('refuses another path, a missing name, and names that are none', () => {
    expect(() => parseReviewUri('/open', 'project=a&worktree=w')).toThrow(/does not know the link/);
    expect(() => parseReviewUri('/review', 'project=a')).toThrow(/must name a project and a worktree/);
    expect(() => parseReviewUri('/review', 'worktree=w')).toThrow(/must name a project and a worktree/);
    expect(() => parseReviewUri('/review', 'project=Big&worktree=w')).toThrow(/not the name of a project/);
    expect(() => parseReviewUri('/review', 'project=a&worktree=../x')).toThrow(/not the name of a worktree/);
    expect(() => parseReviewUri('/review', 'project=a&worktree=.hidden')).toThrow(/not the name of a worktree/);
    // (the main checkout is no worktree: nothing opens it)
    expect(() => parseReviewUri('/review', 'project=a&worktree=.')).toThrow(/not the name of a worktree/);
  });
});
