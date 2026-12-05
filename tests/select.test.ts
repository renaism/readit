import { describe, expect, it } from 'vitest';
import type { NormalizedThread, PostNode } from '@/adapters/types';
import { DEFAULT_TOKEN_BUDGET, selectComments, type TokenBudget } from '@/pipeline';

const ROOT_ID = 'root-post';

function longBody(label: string): string {
  return `${label} ${'This is a detailed explanation with enough words to consume a meaningful part of the token budget. '.repeat(
    3,
  )}`.trim();
}

function buildThread(): NormalizedThread {
  const comments: PostNode[] = [];
  let index = 0;

  for (let top = 0; top < 10; top += 1) {
    let parentId = ROOT_ID;
    const branchLength = 10;
    for (let depth = 1; depth <= branchLength; depth += 1) {
      const id = `c${index}`;
      // High scores near the start, low scores deeper in each branch.
      const score = Math.max(0, 120 - index * 2 - depth * 3);
      const node: PostNode = {
        id,
        parentId,
        depth,
        author: `user_${index}`,
        score,
        bodyMarkdown: longBody(`Comment ${index} at depth ${depth}.`),
      };
      if ((index === 5 && depth === 1) || (index === 50 && depth === 1)) {
        node.isOP = true;
        node.score = 0;
      }
      comments.push(node);
      parentId = id;
      index += 1;
    }
  }

  const rootChildren = comments
    .filter((comment) => comment.parentId === ROOT_ID)
    .map((comment) => comment.id);

  return {
    source: {
      site: 'test',
      url: 'https://example.com/thread',
      title: 'Synthetic thread',
      community: 'r/test',
    },
    root: {
      id: ROOT_ID,
      depth: 0,
      bodyMarkdown: 'A short original post asking for advice.',
      isOP: true,
      children: rootChildren,
    },
    comments,
  };
}

const thread = buildThread();

function tightBudget(): TokenBudget {
  return { ...DEFAULT_TOKEN_BUDGET, maxInput: 5_000 };
}

function generousBudget(): TokenBudget {
  return { ...DEFAULT_TOKEN_BUDGET, maxInput: 100_000 };
}

describe('selectComments', () => {
  it('selects only the top-ranked comments under a tight budget', () => {
    const result = selectComments(thread, tightBudget());
    const ids = new Set(result.comments.map((comment) => comment.id));

    expect(result.comments.length).toBeLessThan(thread.comments.length);
    expect(ids.has('c0')).toBe(true);
    expect(ids.has('c99')).toBe(false);
  });

  it('keeps every comment under a generous budget', () => {
    const result = selectComments(thread, generousBudget());
    expect(result.comments).toHaveLength(thread.comments.length);
    expect(new Set(result.comments.map((comment) => comment.id))).toEqual(
      new Set(thread.comments.map((comment) => comment.id)),
    );
  });

  it('always includes OP comments, even with low scores', () => {
    const result = selectComments(thread, tightBudget());
    const ids = new Set(result.comments.map((comment) => comment.id));
    expect(ids.has('c5')).toBe(true);
  });

  it('includes every ancestor of a selected reply', () => {
    const result = selectComments(thread, tightBudget());
    const ids = new Set(result.comments.map((comment) => comment.id));
    const byId = new Map(thread.comments.map((comment) => [comment.id, comment]));

    for (const comment of result.comments) {
      if (comment.parentId === ROOT_ID) {
        continue;
      }
      expect(comment.parentId).toBeDefined();
      expect(ids.has(comment.parentId as string)).toBe(true);
      expect(byId.has(comment.parentId as string)).toBe(true);
    }
  });

  it('returns comments in tree order', () => {
    const result = selectComments(thread, tightBudget());
    const order = new Map(thread.comments.map((comment, index) => [comment.id, index]));
    const indexes = result.comments.map((comment) => order.get(comment.id) as number);
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
  });

  it('warns when more than 40% of comment tokens are dropped', () => {
    const result = selectComments(thread, tightBudget());
    expect(result.warnings.some((warning) => warning.includes('drops about'))).toBe(true);
  });

  it('does not warn under the generous budget', () => {
    const result = selectComments(thread, generousBudget());
    expect(result.warnings).toEqual([]);
  });

  it('warns when the original post exceeds the baseline', () => {
    const longRoot: NormalizedThread = {
      ...thread,
      root: { ...thread.root, bodyMarkdown: 'word '.repeat(3_000) },
    };
    const result = selectComments(longRoot, tightBudget());
    expect(result.warnings.some((warning) => warning.includes('truncated'))).toBe(true);
  });
});
