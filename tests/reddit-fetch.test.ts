import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearRedditCache,
  fetchRedditJson,
  RedditFetchError,
  resolveRedditShareLink,
} from '@/adapters/reddit/fetch';

function loadResponseFixture(): unknown {
  const raw = readFileSync(new URL('./fixtures/reddit/short-thread.json', import.meta.url), 'utf8');
  return JSON.parse(raw);
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

function htmlResponse(status = 200): Response {
  return new Response('<!doctype html><html><body>challenge</body></html>', {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
}

const fixture = loadResponseFixture();

describe('fetchRedditJson', () => {
  beforeEach(() => {
    clearRedditCache();
  });

  it('builds the .json URL, sets headers, and caches the result', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(jsonResponse(fixture));

    const first = await fetchRedditJson(
      { postId: 'short01', subreddit: 'AskReddit' },
      { fetch: fetchMock, origin: 'https://old.reddit.com' },
    );
    const second = await fetchRedditJson(
      { postId: 'short01', subreddit: 'AskReddit' },
      { fetch: fetchMock, origin: 'https://old.reddit.com' },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [target, init] = fetchMock.mock.calls[0] ?? [];
    expect(target).toBeInstanceOf(URL);
    const url = target as URL;
    expect(url.origin).toBe('https://old.reddit.com');
    expect(url.pathname).toBe('/r/AskReddit/comments/short01.json');
    expect(url.searchParams.get('raw_json')).toBe('1');
    expect(url.searchParams.get('limit')).toBe('500');
    expect(url.searchParams.get('sort')).toBe('top');
    expect((init as RequestInit).credentials).toBe('same-origin');
    expect((init as RequestInit).headers).toEqual({ Accept: 'application/json' });

    expect(first).toEqual(second);
  });

  it('shares a single in-flight request for the same post', async () => {
    let resolveFetch: ((response: Response) => void) | undefined;
    const fetchMock = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const first = fetchRedditJson('inflight01', { fetch: fetchMock });
    const second = fetchRedditJson('inflight01', { fetch: fetchMock });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveFetch?.(jsonResponse(fixture));

    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
  });

  it('supports the fetchRedditJson(postId, signal) shorthand', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(jsonResponse(fixture));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();

    try {
      await fetchRedditJson('signal01', controller.signal);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal).toBe(controller.signal);
  });

  it('reports 403 as a non-retryable forbidden error', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(jsonResponse({ message: 'Forbidden' }, 403));

    await expect(fetchRedditJson('forbidden01', { fetch: fetchMock })).rejects.toMatchObject({
      name: 'RedditFetchError',
      code: 'forbidden',
      status: 403,
      retryable: false,
    });
  });

  it('reports 429 with Retry-After information', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(
      jsonResponse({ message: 'Too Many Requests' }, 429, { 'retry-after': '2' }),
    );

    await expect(fetchRedditJson('ratelimit01', { fetch: fetchMock })).rejects.toMatchObject({
      code: 'rate_limited',
      status: 429,
      retryable: true,
      retryAfterMs: 2000,
    });
  });

  it('reports 404 as not found', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(jsonResponse({ message: 'Not Found' }, 404));

    await expect(fetchRedditJson('missing01', { fetch: fetchMock })).rejects.toMatchObject({
      code: 'not_found',
      status: 404,
      retryable: false,
    });
  });

  it('detects an HTML captcha challenge', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(htmlResponse());

    await expect(fetchRedditJson('captcha01', { fetch: fetchMock })).rejects.toMatchObject({
      code: 'captcha',
      retryable: true,
    });
  });

  it('rejects malformed JSON', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(
      new Response('not valid json', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await expect(fetchRedditJson('badjson01', { fetch: fetchMock })).rejects.toMatchObject({
      code: 'invalid_json',
    });
  });

  it('rejects JSON with an unexpected shape', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(jsonResponse({ error: 403 }));

    await expect(fetchRedditJson('badshape01', { fetch: fetchMock })).rejects.toMatchObject({
      code: 'schema_error',
    });
  });

  it('wraps network failures', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockRejectedValue(new TypeError('network down'));

    await expect(fetchRedditJson('network01', { fetch: fetchMock })).rejects.toMatchObject({
      code: 'network_error',
      retryable: true,
    });
  });

  it('handles a redirect to a different post as moved', async () => {
    const response = jsonResponse(fixture);
    Object.defineProperty(response, 'redirected', { value: true });
    Object.defineProperty(response, 'url', {
      value: 'https://www.reddit.com/r/AskReddit/comments/other99/title/',
    });

    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(response);

    await expect(
      fetchRedditJson({ postId: 'short01', subreddit: 'AskReddit' }, { fetch: fetchMock }),
    ).rejects.toMatchObject({
      code: 'moved',
      retryable: false,
    });
  });

  it('throws a typed error class', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(jsonResponse({ message: 'Forbidden' }, 403));

    await expect(fetchRedditJson('typed01', { fetch: fetchMock })).rejects.toBeInstanceOf(
      RedditFetchError,
    );
  });
});

describe('resolveRedditShareLink', () => {
  beforeEach(() => {
    clearRedditCache();
  });

  it('returns the post identity from the redirect target', async () => {
    const response = htmlResponse();
    Object.defineProperty(response, 'url', {
      value: 'https://www.reddit.com/r/programming/comments/abc123/some_post_title/',
    });
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(response);

    const info = await resolveRedditShareLink('https://www.reddit.com/r/programming/s/sometoken', {
      fetch: fetchMock,
    });

    expect(info).toMatchObject({
      subreddit: 'programming',
      postId: 'abc123',
      slug: 'some_post_title',
      isShare: false,
    });
  });

  it('fails when the share link does not resolve to a post', async () => {
    const response = htmlResponse();
    Object.defineProperty(response, 'url', {
      value: 'https://www.reddit.com/r/programming/',
    });
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(response);

    await expect(
      resolveRedditShareLink('https://www.reddit.com/r/programming/s/sometoken', {
        fetch: fetchMock,
      }),
    ).rejects.toMatchObject({
      code: 'share_unresolved',
    });
  });
});
