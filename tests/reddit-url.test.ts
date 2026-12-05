import { describe, expect, it } from 'vitest';
import { redditAdapter } from '@/adapters/reddit';
import { RedditUrl } from '@/adapters/reddit/fetch';
import { detectAdapter, registry } from '@/adapters/registry';

describe('RedditUrl.parse', () => {
  it.each([
    'https://www.reddit.com/r/programming/comments/abc123/some_post_title/',
    'https://old.reddit.com/r/programming/comments/abc123/some_post_title/',
    'https://reddit.com/r/programming/comments/abc123/',
    'https://new.reddit.com/r/programming/comments/abc123/',
    'https://sh.reddit.com/r/programming/comments/abc123/',
    'https://amp.reddit.com/r/programming/comments/abc123/',
    'https://www.reddit.com/r/programming/comments/abc123/some_post_title/?sort=top',
    'https://www.reddit.com/comments/abc123/some_post_title/',
  ])('extracts the post id from %s', (input) => {
    const parsed = RedditUrl.parse(new URL(input));
    expect(parsed).not.toBeNull();
    expect(parsed?.postId).toBe('abc123');
    expect(parsed?.isShare).toBe(false);
  });

  it('extracts the subreddit and slug', () => {
    const parsed = RedditUrl.parse(
      new URL('https://www.reddit.com/r/programming/comments/abc123/some_post_title/'),
    );
    expect(parsed).toMatchObject({
      subreddit: 'programming',
      postId: 'abc123',
      slug: 'some_post_title',
      isShare: false,
    });
  });

  it('strips query strings and hashes from the path identity', () => {
    const parsed = RedditUrl.parse(
      new URL('https://www.reddit.com/r/programming/comments/abc123/title/?sort=top#comment'),
    );
    expect(parsed?.postId).toBe('abc123');
    expect(parsed?.slug).toBe('title');
  });

  it('accepts string input', () => {
    const parsed = RedditUrl.parse('https://www.reddit.com/r/test/comments/xyz789/');
    expect(parsed?.postId).toBe('xyz789');
  });

  it.each([
    'https://www.reddit.com/',
    'https://www.reddit.com/r/programming/',
    'https://www.reddit.com/user/spez/',
    'https://www.reddit.com/search?q=typescript',
    'https://www.reddit.com/r/programming/wiki/index',
    'https://www.reddit.com/r/programming/about/modqueue',
    'https://www.reddit.com/r/programming/comments/',
    'https://www.reddit.com/r/programming/comments/abc-123/',
    'https://notreddit.com/r/programming/comments/abc123/',
    'https://example.com/r/programming/comments/abc123/',
  ])('returns null for non-post URL %s', (input) => {
    expect(RedditUrl.parse(new URL(input))).toBeNull();
  });

  it('rejects non-http protocols', () => {
    expect(RedditUrl.parse('mailto:someone@reddit.com')).toBeNull();
  });
});

describe('Reddit share links', () => {
  const shareUrl = new URL('https://www.reddit.com/r/programming/s/sometoken');

  it('detects share links without a post id', () => {
    const parsed = RedditUrl.parse(shareUrl);
    expect(parsed).toEqual({
      subreddit: 'programming',
      shareToken: 'sometoken',
      isShare: true,
    });
    expect(parsed?.postId).toBeUndefined();
  });

  it('matches the adapter but requires redirect resolution', () => {
    expect(redditAdapter.matches(shareUrl)).toBe(true);
    expect(redditAdapter.getThreadKey(shareUrl)).toBe('share:programming/sometoken');
  });
});

describe('RedditUrl.canonical', () => {
  it('builds a clean canonical URL', () => {
    expect(
      RedditUrl.canonical({
        subreddit: 'programming',
        postId: 'abc123',
        slug: 'some_post_title',
        isShare: false,
      }),
    ).toBe('https://www.reddit.com/r/programming/comments/abc123/some_post_title');
  });

  it('works without an optional slug or subreddit', () => {
    expect(RedditUrl.canonical({ postId: 'abc123', isShare: false })).toBe(
      'https://www.reddit.com/comments/abc123',
    );
  });

  it('returns an empty string for unresolved share links', () => {
    expect(RedditUrl.canonical({ subreddit: 'test', shareToken: 'token', isShare: true })).toBe('');
  });
});

describe('RedditUrl.toJsonUrl', () => {
  it('adds the JSON and ranking query parameters', () => {
    const url = RedditUrl.toJsonUrl(
      { subreddit: 'programming', postId: 'abc123', isShare: false },
      'https://old.reddit.com',
    );
    expect(url.origin).toBe('https://old.reddit.com');
    expect(url.pathname).toBe('/r/programming/comments/abc123.json');
    expect(url.searchParams.get('raw_json')).toBe('1');
    expect(url.searchParams.get('limit')).toBe('500');
    expect(url.searchParams.get('sort')).toBe('top');
  });
});

describe('redditAdapter URL methods', () => {
  it('matches post URLs and exposes the canonical thread key', () => {
    const url = new URL('https://old.reddit.com/r/programming/comments/abc123/title/');
    expect(redditAdapter.matches(url)).toBe(true);
    expect(redditAdapter.getThreadKey(url)).toBe('abc123');
  });

  it('does not match subreddit listings', () => {
    expect(redditAdapter.matches(new URL('https://www.reddit.com/r/programming/'))).toBe(false);
    expect(redditAdapter.getThreadKey(new URL('https://www.reddit.com/r/programming/'))).toBe('');
  });

  it('is registered in the application registry', () => {
    expect(registry.get('reddit')).toBe(redditAdapter);
    expect(detectAdapter(new URL('https://www.reddit.com/r/test/comments/abc123/'))).toBe(
      redditAdapter,
    );
  });
});
