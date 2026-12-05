import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normalize, sanitizeMarkdown } from '@/adapters/reddit/normalize';
import { type RedditPostResponse, RedditPostResponseSchema } from '@/adapters/reddit/schema';
import type { NormalizedThread, PostNode } from '@/adapters/types';

const fixtures = {
  'short-thread': 'https://www.reddit.com/r/AskReddit/comments/short01/what_is_a_small_habit/',
  'nested-thread':
    'https://www.reddit.com/r/test/comments/nested01/how_deep_does_the_comment_tree_go/',
  'deleted-comments':
    'https://www.reddit.com/r/test/comments/deleted01/a_thread_with_deleted_parents/',
  'locked-post':
    'https://www.reddit.com/r/test/comments/locked01/this_thread_is_locked_and_archived/',
  'more-stubs':
    'https://www.reddit.com/r/test/comments/morestub/a_thread_with_comments_that_were_not_loaded/',
  'long-post': 'https://www.reddit.com/r/test/comments/long001/a_very_long_original_post/',
  'empty-comments':
    'https://www.reddit.com/r/test/comments/empty01/every_visible_comment_is_deleted_or_empty/',
  'nsfw-tagged': 'https://www.reddit.com/r/test/comments/nsfw01/an_adults_only_discussion/',
  crosspost:
    'https://www.reddit.com/r/test/comments/cross01/a_link_post_that_points_somewhere_else/',
  malformed: 'https://www.reddit.com/r/test/comments/mal01/a_post_with_almost_every_field_missing/',
} as const;

type FixtureName = keyof typeof fixtures;

function loadFixture(name: FixtureName): RedditPostResponse {
  const raw = readFileSync(new URL(`./fixtures/reddit/${name}.json`, import.meta.url), 'utf8');
  return RedditPostResponseSchema.parse(JSON.parse(raw));
}

function normalizeFixture(name: FixtureName): NormalizedThread {
  return normalize(loadFixture(name), new URL(fixtures[name]));
}

function findComment(thread: NormalizedThread, id: string): PostNode {
  const comment = thread.comments.find((node) => node.id === id);
  if (!comment) {
    throw new Error(`Missing comment ${id}`);
  }
  return comment;
}

describe('normalize: short thread', () => {
  const thread = normalizeFixture('short-thread');

  it('normalizes the source and original post', () => {
    expect(thread.source.site).toBe('reddit');
    expect(thread.source.community).toBe('r/AskReddit');
    expect(thread.source.title).toBe('What is a small habit that improved your life?');
    expect(thread.source.author).toBe('curious_user');
    expect(thread.source.url).toBe(
      'https://www.reddit.com/r/AskReddit/comments/short01/what_is_a_small_habit',
    );
    expect(thread.root.id).toBe('short01');
    expect(thread.root.isOP).toBe(true);
    expect(thread.root.score).toBe(1234);
    expect(thread.root.bodyMarkdown).toContain('looking for tiny habits');
    expect(thread.stats).toEqual({
      score: 1234,
      commentCount: 12,
      locked: false,
      nsfw: false,
    });
  });

  it('attaches top-level comments to the root post', () => {
    for (const id of ['c1', 'c2', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10']) {
      expect(findComment(thread, id).parentId).toBe('short01');
    }
    expect(thread.comments).toHaveLength(11);
  });

  it('keeps parent-child links for nested replies', () => {
    expect(findComment(thread, 'c2').children).toEqual(['c2r1']);
    expect(findComment(thread, 'c2r1').parentId).toBe('c2');
    expect(findComment(thread, 'c2r1').depth).toBe(2);
  });

  it('drops short chatter but preserves OP comments', () => {
    expect(thread.comments.some((node) => node.id === 'c3')).toBe(false);
  });

  it('removes zero-width characters and collapses blank-line runs', () => {
    expect(findComment(thread, 'c1').bodyMarkdown).not.toMatch(/[\u200b-\u200d\ufeff]/);
    expect(findComment(thread, 'c10').bodyMarkdown).not.toContain('\n\n\n');
    expect(findComment(thread, 'c10').bodyMarkdown).toContain('\n\nThat one');
  });

  it('preserves Markdown formatting', () => {
    expect(findComment(thread, 'c2').bodyMarkdown).toContain('**Making the bed**');
    expect(findComment(thread, 'c7').bodyMarkdown).toContain('`const outfit = "ready";`');
  });

  it('clears AutoModerator bodies but keeps their replies', () => {
    const bot = findComment(thread, 'c5');
    expect(bot.bodyMarkdown).toBe('');
    expect(bot.isDeleted).toBe(true);
    expect(bot.children).toEqual(['c5r1']);
    expect(findComment(thread, 'c5r1').parentId).toBe('c5');
  });
});

describe('normalize: deeply nested thread', () => {
  const thread = normalizeFixture('nested-thread');

  it('keeps the full parent chain', () => {
    const expected = [
      ['n1', 'nested01', 1],
      ['n2', 'n1', 2],
      ['n3', 'n2', 3],
      ['n4', 'n3', 4],
      ['n5', 'n4', 5],
      ['n6', 'n5', 6],
    ] as const;

    for (const [id, parentId, depth] of expected) {
      const comment = findComment(thread, id);
      expect(comment.parentId).toBe(parentId);
      expect(comment.depth).toBe(depth);
    }
  });

  it('flattens in depth-first order', () => {
    expect(thread.comments.map((node) => node.id)).toEqual([
      'n1',
      'n2',
      'n3',
      'n4',
      'n5',
      'n6',
      'n1b',
      'n7',
    ]);
    expect(thread.root.children).toEqual(['n1', 'n7']);
    expect(findComment(thread, 'n1').children).toEqual(['n2', 'n1b']);
  });

  it('preserves Markdown while stripping zero-width characters', () => {
    expect(findComment(thread, 'n1').bodyMarkdown).toContain('**bold**');
    expect(findComment(thread, 'n1').bodyMarkdown).toContain('[a link](https://example.com)');
    expect(findComment(thread, 'n2').bodyMarkdown).not.toMatch(/[\u200b-\u200d\ufeff]/);
    expect(findComment(thread, 'n2').bodyMarkdown).toContain('Zerowidth and format');
  });

  it('does not collapse blank lines inside fenced code blocks', () => {
    expect(findComment(thread, 'n3').bodyMarkdown).toContain('const value = 1;\n\n\nconsole.log');
  });
});

describe('normalize: deleted comments', () => {
  const thread = normalizeFixture('deleted-comments');

  it('marks deleted and removed comments while keeping children', () => {
    for (const [id, childId] of [
      ['d1', 'd1c'],
      ['d2', 'd2c'],
    ] as const) {
      const deleted = findComment(thread, id);
      expect(deleted.isDeleted).toBe(true);
      expect(deleted.bodyMarkdown).toBe('');
      expect(deleted.children).toEqual([childId]);
      expect(findComment(thread, childId).parentId).toBe(id);
    }

    expect(findComment(thread, 'd4').isDeleted).toBe(true);
    expect(findComment(thread, 'd3').isDeleted).toBeUndefined();
    expect(findComment(thread, 'd3').bodyMarkdown).toContain('normal comment');
    expect(thread.comments).toHaveLength(6);
  });
});

describe('normalize: locked post', () => {
  const thread = normalizeFixture('locked-post');

  it('records locked/archived stats', () => {
    expect(thread.stats?.locked).toBe(true);
    expect(thread.stats?.score).toBe(9001);
    expect(thread.source.flair).toEqual(['Archived']);
  });
});

describe('normalize: more stubs', () => {
  const thread = normalizeFixture('more-stubs');

  it('turns top-level more stubs into warning nodes', () => {
    const more = findComment(thread, 'more1');
    expect(more.isDeleted).toBe(true);
    expect(more.parentId).toBe('morestub');
    expect(more.bodyMarkdown).toBe('[+3 more comments not loaded]');
    expect(thread.warnings).toContain('5 additional comments not loaded');
  });

  it('keeps nested more stubs attached to their parent', () => {
    const nestedMore = findComment(thread, 'more_nested');
    expect(nestedMore.parentId).toBe('m1');
    expect(nestedMore.bodyMarkdown).toBe('[+2 more comments not loaded]');
    expect(findComment(thread, 'm1').children).toEqual(['m1r1', 'more_nested']);
  });
});

describe('normalize: long post', () => {
  const thread = normalizeFixture('long-post');

  it('keeps the full selftext', () => {
    expect(thread.root.bodyMarkdown.length).toBeGreaterThan(5000);
    expect(thread.root.bodyMarkdown).toContain('Paragraph 20');
    expect(thread.root.bodyMarkdown).toContain(
      '[reference link](https://example.com/reference/20)',
    );
  });
});

describe('normalize: empty comments', () => {
  const thread = normalizeFixture('empty-comments');

  it('keeps deleted placeholders and drops empty/short leaves', () => {
    expect(thread.comments.map((node) => node.id)).toEqual(['e1', 'e2']);
    expect(thread.comments.every((node) => node.isDeleted === true)).toBe(true);
    expect(thread.comments.every((node) => node.bodyMarkdown === '')).toBe(true);
    expect(thread.root.children).toEqual(['e1', 'e2']);
  });
});

describe('normalize: NSFW and crossposts', () => {
  it('records the NSFW flag and flair', () => {
    const thread = normalizeFixture('nsfw-tagged');
    expect(thread.stats?.nsfw).toBe(true);
    expect(thread.source.flair).toEqual(['NSFW']);
  });

  it('stores the linked URL for crossposts/link posts', () => {
    const thread = normalizeFixture('crosspost');
    expect(thread.source.flair).toEqual(['News', 'https://example.com/some-article']);
    expect(thread.root.bodyMarkdown).toBe('');
    expect(thread.stats?.score).toBe(640);
  });
});

describe('normalize: malformed input', () => {
  const thread = normalizeFixture('malformed');

  it('tolerates missing fields', () => {
    expect(thread.source.title).toBe('A post with almost every field missing');
    expect(thread.source.author).toBeUndefined();
    expect(thread.source.createdAt).toBeUndefined();
    expect(thread.root.id).toBe('mal01');
    expect(thread.root.bodyMarkdown).toBe('');
    expect(thread.root.score).toBeUndefined();
    expect(thread.stats).toBeUndefined();
  });

  it('retains an empty more stub as a warning', () => {
    expect(thread.comments).toHaveLength(1);
    expect(thread.comments[0]).toMatchObject({
      id: 'more-mal01-0',
      parentId: 'mal01',
      bodyMarkdown: '[+0 more comments not loaded]',
      isDeleted: true,
    });
    expect(thread.warnings).toEqual(['Some additional comments were not loaded']);
  });
});

describe('sanitizeMarkdown', () => {
  it('strips zero-width characters and normalizes CRLF', () => {
    expect(sanitizeMarkdown('a\u200bb\u200cc\u200dd\ufeff\r\ne')).toBe('abcd\ne');
  });

  it('collapses runs of blank lines to one blank line', () => {
    expect(sanitizeMarkdown('one\n\n\n\n\ntwo')).toBe('one\n\ntwo');
  });

  it('leaves fenced code blocks untouched', () => {
    expect(sanitizeMarkdown('before\n\n```\na\n\n\nb\n```\n\nafter')).toBe(
      'before\n\n```\na\n\n\nb\n```\n\nafter',
    );
  });

  it('returns an empty string for empty input', () => {
    expect(sanitizeMarkdown('')).toBe('');
  });
});
