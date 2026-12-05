import { describe, expect, it } from 'vitest';
import type { PostNode } from '@/adapters/types';
import { filterComments, filterCommentsDetailed } from '@/pipeline';

function node(overrides: Partial<PostNode> & Pick<PostNode, 'id'>): PostNode {
  return {
    depth: 1,
    bodyMarkdown: 'A perfectly reasonable comment body.',
    ...overrides,
  };
}

describe('filterComments', () => {
  it('removes deleted leaves but keeps deleted structural parents', () => {
    const comments = [
      node({ id: 'deleted-parent', isDeleted: true, bodyMarkdown: '', children: ['live-child'] }),
      node({ id: 'live-child', parentId: 'deleted-parent' }),
      node({ id: 'deleted-leaf', isDeleted: true, bodyMarkdown: '' }),
    ];

    const result = filterComments(comments);
    expect(result.map((comment) => comment.id)).toEqual(['deleted-parent', 'live-child']);
  });

  it('drops excluded bot accounts and reattaches their children', () => {
    const comments = [
      node({
        id: 'bot',
        author: 'AutoModerator',
        bodyMarkdown: 'Automated reminder',
        children: ['reply'],
      }),
      node({ id: 'reply', parentId: 'bot', depth: 2 }),
    ];

    const result = filterComments(comments);
    expect(result.map((comment) => comment.id)).toEqual(['reply']);
    expect(result[0]?.parentId).toBeUndefined();
    expect(result[0]?.depth).toBe(1);
  });

  it('removes duplicate normalized bodies, keeping the first', () => {
    const comments = [
      node({ id: 'first', bodyMarkdown: 'Same   TEXT here' }),
      node({ id: 'second', parentId: 'first', bodyMarkdown: 'same text   here' }),
    ];

    const result = filterComments(comments);
    expect(result.map((comment) => comment.id)).toEqual(['first']);
  });

  it('drops short comments unless they are OP or distinguished', () => {
    const comments = [
      node({ id: 'short', bodyMarkdown: 'Thanks!' }),
      node({ id: 'op', bodyMarkdown: 'Ty!', isOP: true }),
      node({ id: 'mod', bodyMarkdown: 'Thx!', distinguished: 'moderator' }),
      node({ id: 'admin', bodyMarkdown: 'OK!', distinguished: 'admin' }),
    ];

    const result = filterComments(comments);
    expect(result.map((comment) => comment.id)).toEqual(['op', 'mod', 'admin']);
  });

  it('drops crowd-controlled comments', () => {
    const comments = [
      node({ id: 'crowd', collapsedBecauseCrowdControl: true }),
      node({ id: 'normal' }),
    ];

    expect(filterComments(comments).map((comment) => comment.id)).toEqual(['normal']);
  });

  it('warns when more than half of the comments are filtered', () => {
    const comments = [
      node({ id: 'keep' }),
      node({ id: 'drop-1', bodyMarkdown: 'no' }),
      node({ id: 'drop-2', bodyMarkdown: 'no' }),
      node({ id: 'drop-3', bodyMarkdown: 'no' }),
    ];

    const result = filterCommentsDetailed(comments);
    expect(result.filteredCount).toBe(3);
    expect(result.warnings[0]).toContain('75%');
  });

  it('does not warn below the threshold', () => {
    const comments = [node({ id: 'keep' }), node({ id: 'drop', bodyMarkdown: 'no' })];
    expect(filterCommentsDetailed(comments).warnings).toEqual([]);
  });

  it('never mutates the input nodes', () => {
    const comments = [
      node({ id: 'bot', author: 'RedditModerator', children: ['reply'] }),
      node({ id: 'reply', parentId: 'bot', depth: 2 }),
    ];
    filterComments(comments);
    expect(comments[1]?.parentId).toBe('bot');
    expect(comments[1]?.depth).toBe(2);
  });
});
