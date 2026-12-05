import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RedditCommentSchema, RedditPostResponseSchema } from '@/adapters/reddit/schema';

const fixtures = [
  'short-thread',
  'nested-thread',
  'deleted-comments',
  'locked-post',
  'more-stubs',
  'long-post',
  'empty-comments',
  'nsfw-tagged',
  'crosspost',
  'malformed',
] as const;

function readFixture(name: (typeof fixtures)[number]): unknown {
  const raw = readFileSync(new URL(`./fixtures/reddit/${name}.json`, import.meta.url), 'utf8');
  return JSON.parse(raw);
}

describe('RedditPostResponseSchema', () => {
  it.each(fixtures)('validates the %s fixture', (name) => {
    const parsed = RedditPostResponseSchema.parse(readFixture(name));
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.data?.children).toBeTruthy();
    expect(parsed[1]?.data?.children).toBeTruthy();
  });

  it('tolerates missing post fields', () => {
    const parsed = RedditPostResponseSchema.parse(readFixture('malformed'));
    expect(parsed[0]?.data?.children?.[0]?.data?.id).toBe('mal01');
    expect(parsed[0]?.data?.children?.[0]?.data?.selftext).toBeUndefined();
  });

  it('rejects a response that is not a two-item tuple', () => {
    expect(() => RedditPostResponseSchema.parse({ error: 403 })).toThrow();
    expect(() => RedditPostResponseSchema.parse([])).toThrow();
  });
});

describe('RedditCommentSchema', () => {
  it('accepts deleted authors and empty reply strings', () => {
    const parsed = RedditCommentSchema.parse({
      id: 'c1',
      parent_id: 't3_post',
      body: '[deleted]',
      author: '[deleted]',
      created_utc: 1700000000,
      score: null,
      depth: 1,
      replies: '',
    });

    expect(parsed.author).toBe('[deleted]');
    expect(parsed.score).toBeNull();
    expect(parsed.replies).toBe('');
  });

  it('passes through unknown fields', () => {
    const parsed = RedditCommentSchema.parse({
      id: 'c1',
      body: 'hello world',
      some_future_field: 'kept',
    });
    expect(parsed).toMatchObject({ some_future_field: 'kept' });
  });
});
