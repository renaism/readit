import type { FetchContext } from '../types';
import { type RedditPostResponse, RedditPostResponseSchema } from './schema';

/**
 * A parsed Reddit thread URL.
 *
 * `postId` is present for normal post URLs. Share links
 * (`/r/{subreddit}/s/{token}`) only expose a token until the redirect is
 * resolved by {@link resolveRedditShareLink}.
 */
export interface RedditUrlInfo {
  subreddit?: string;
  postId?: string;
  slug?: string;
  shareToken?: string;
  isShare: boolean;
}

const REDDIT_HOST_RE = /(^|\.)reddit\.com$/i;
const ID_RE = /^[a-z0-9]+$/i;
const SHARE_TOKEN_RE = /^[a-z0-9_-]+$/i;
const SUBREDDIT_RE = /^[a-z0-9_]+$/i;
const DEFAULT_ORIGIN = 'https://www.reddit.com';

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isRedditHost(hostname: string): boolean {
  return REDDIT_HOST_RE.test(hostname);
}

export const RedditUrl = {
  /**
   * Parse a Reddit URL into its post identity.
   *
   * Returns `null` for anything that is not a post or a post share link:
   * front page, user profiles, search, subreddit listings, wikis, mod queues.
   */
  parse(input: string | URL): RedditUrlInfo | null {
    let url: URL;
    try {
      url = input instanceof URL ? input : new URL(input);
    } catch {
      return null;
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }
    if (!isRedditHost(url.hostname)) {
      return null;
    }

    const segments = url.pathname
      .split('/')
      .filter((segment) => segment.length > 0)
      .map(safeDecode);

    if (segments.length === 0) {
      return null;
    }

    // /r/{subreddit}/s/{token}
    if (
      segments.length >= 4 &&
      segments[0]?.toLowerCase() === 'r' &&
      segments[2]?.toLowerCase() === 's'
    ) {
      const subreddit = segments[1];
      const shareToken = segments[3];
      if (
        !subreddit ||
        !shareToken ||
        !SUBREDDIT_RE.test(subreddit) ||
        !SHARE_TOKEN_RE.test(shareToken)
      ) {
        return null;
      }
      return { subreddit, shareToken, isShare: true };
    }

    // /r/{subreddit}/comments/{postId}/{slug}
    if (
      segments.length >= 4 &&
      segments[0]?.toLowerCase() === 'r' &&
      segments[2]?.toLowerCase() === 'comments'
    ) {
      const subreddit = segments[1];
      const postId = segments[3];
      if (!subreddit || !postId || !SUBREDDIT_RE.test(subreddit) || !ID_RE.test(postId)) {
        return null;
      }
      return {
        subreddit,
        postId,
        slug: segments[4],
        isShare: false,
      };
    }

    // /comments/{postId}/{slug}
    if (segments[0]?.toLowerCase() === 'comments') {
      const postId = segments[1];
      if (!postId || !ID_RE.test(postId)) {
        return null;
      }
      return { postId, slug: segments[2], isShare: false };
    }

    return null;
  },

  /** Canonical, query-free URL for a parsed post. */
  canonical(info: RedditUrlInfo): string {
    if (!info.postId) {
      return '';
    }
    const subreddit = info.subreddit ? `/r/${encodeURIComponent(info.subreddit)}` : '';
    const slug = info.slug ? `/${encodeURIComponent(info.slug)}` : '';
    return `${DEFAULT_ORIGIN}${subreddit}/comments/${encodeURIComponent(info.postId)}${slug}`;
  },

  /** Build the `.json` URL used to fetch a thread. */
  toJsonUrl(info: RedditUrlInfo, origin?: string): URL {
    if (!info.postId) {
      throw new Error('Cannot build a .json URL for an unresolved Reddit share link');
    }

    const base = origin ?? DEFAULT_ORIGIN;
    const subreddit = info.subreddit ? `/r/${encodeURIComponent(info.subreddit)}` : '';
    const url = new URL(`${subreddit}/comments/${encodeURIComponent(info.postId)}.json`, base);
    url.searchParams.set('raw_json', '1');
    url.searchParams.set('limit', '500');
    url.searchParams.set('sort', 'top');
    return url;
  },
};

export type RedditFetchErrorCode =
  | 'forbidden'
  | 'rate_limited'
  | 'not_found'
  | 'moved'
  | 'captcha'
  | 'not_json'
  | 'http_error'
  | 'network_error'
  | 'invalid_json'
  | 'schema_error'
  | 'share_unresolved';

export class RedditFetchError extends Error {
  readonly code: RedditFetchErrorCode;
  readonly status?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly url?: string;

  constructor(
    code: RedditFetchErrorCode,
    message: string,
    options: {
      status?: number;
      retryable?: boolean;
      retryAfterMs?: number;
      url?: string;
      cause?: unknown;
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'RedditFetchError';
    this.code = code;
    this.status = options.status;
    this.retryable = options.retryable ?? false;
    this.retryAfterMs = options.retryAfterMs;
    this.url = options.url;
  }
}

export interface RedditFetchTarget {
  postId: string;
  subreddit?: string;
  /** Origin to fetch from; defaults to the Reddit page origin. */
  origin?: string;
}

interface RedditCacheEntry {
  data: RedditPostResponse;
  ts: number;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, RedditCacheEntry>();
const inflight = new Map<string, Promise<RedditPostResponse>>();

/** Test helper: drop all cached and in-flight requests. */
export function clearRedditCache(): void {
  cache.clear();
  inflight.clear();
}

function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    typeof value === 'object' &&
    value !== null &&
    'aborted' in value &&
    typeof (value as AbortSignal).aborted === 'boolean' &&
    'addEventListener' in value
  );
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function readRetryAfter(value: string | null): number | undefined {
  if (!value) {
    return undefined;
  }

  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }

  const timestamp = Date.parse(value);
  if (Number.isFinite(timestamp)) {
    return Math.max(0, timestamp - Date.now());
  }

  return undefined;
}

function resolveOrigin(target: RedditFetchTarget, ctx: FetchContext): string {
  const candidate = target.origin ?? ctx.origin;
  if (candidate) {
    return candidate.replace(/\/+$/, '');
  }

  if (typeof location !== 'undefined' && isRedditHost(location.hostname)) {
    return location.origin;
  }

  return DEFAULT_ORIGIN;
}

function looksLikeHtml(text: string): boolean {
  const start = text.trimStart().slice(0, 200).toLowerCase();
  return start.startsWith('<!doctype html') || start.startsWith('<html') || start.includes('<body');
}

/**
 * Fetch and validate a Reddit thread's `.json` representation.
 *
 * Both `fetchRedditJson(postId, signal)` and
 * `fetchRedditJson({ postId, subreddit }, ctx)` are supported. Responses are
 * cached in memory for 10 minutes and concurrent requests for the same post
 * share a single in-flight promise.
 */
export function fetchRedditJson(
  target: string | RedditFetchTarget,
  ctxOrSignal: FetchContext | AbortSignal = {},
): Promise<RedditPostResponse> {
  const info: RedditFetchTarget = typeof target === 'string' ? { postId: target } : target;
  const ctx: FetchContext = isAbortSignal(ctxOrSignal) ? { signal: ctxOrSignal } : ctxOrSignal;

  const key = info.postId;
  const now = Date.now();
  const cached = cache.get(key);
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    return Promise.resolve(cached.data);
  }
  if (cached) {
    cache.delete(key);
  }

  const existing = inflight.get(key);
  if (existing) {
    return existing;
  }

  const request = requestRedditJson(info, ctx)
    .then((data) => {
      cache.set(key, { data, ts: Date.now() });
      return data;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, request);
  return request;
}

async function requestRedditJson(
  target: RedditFetchTarget,
  ctx: FetchContext,
): Promise<RedditPostResponse> {
  const fetchFn = ctx.fetch ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new RedditFetchError('network_error', 'No fetch implementation is available.');
  }

  const url = RedditUrl.toJsonUrl(
    { postId: target.postId, subreddit: target.subreddit, isShare: false },
    resolveOrigin(target, ctx),
  );
  const urlString = url.toString();

  let res: Response;
  try {
    res = await fetchFn(url, {
      signal: ctx.signal,
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw new RedditFetchError('network_error', 'Could not reach Reddit. Check your connection.', {
      url: urlString,
      retryable: true,
      cause: error,
    });
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  let text: string;
  try {
    text = await res.text();
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw new RedditFetchError('network_error', 'Could not read the response from Reddit.', {
      status: res.status,
      url: res.url || urlString,
      retryable: true,
      cause: error,
    });
  }

  const html = contentType.includes('html') || looksLikeHtml(text);

  if (!res.ok) {
    if (html) {
      throw new RedditFetchError(
        'captcha',
        'Reddit returned a captcha page instead of JSON. Open the thread in a browser tab and try again.',
        { status: res.status, url: res.url || urlString, retryable: true },
      );
    }

    if (res.status === 403) {
      throw new RedditFetchError(
        'forbidden',
        'Reddit refused the request (403). Log in to Reddit or try again later.',
        { status: res.status, url: res.url || urlString, retryable: false },
      );
    }

    if (res.status === 429) {
      const retryAfterMs = readRetryAfter(res.headers.get('retry-after'));
      throw new RedditFetchError(
        'rate_limited',
        'Reddit is rate-limiting requests (429). Wait a moment before retrying.',
        {
          status: res.status,
          url: res.url || urlString,
          retryable: true,
          retryAfterMs,
        },
      );
    }

    if (res.status === 404) {
      throw new RedditFetchError(
        'not_found',
        'That Reddit thread could not be found. It may have been deleted or the URL is wrong.',
        { status: res.status, url: res.url || urlString, retryable: false },
      );
    }

    throw new RedditFetchError(
      'http_error',
      `Reddit returned an unexpected HTTP ${res.status} response.`,
      {
        status: res.status,
        url: res.url || urlString,
        retryable: res.status >= 500,
      },
    );
  }

  if (res.redirected) {
    const finalUrl = res.url ? RedditUrl.parse(res.url) : null;
    if (!finalUrl?.postId || finalUrl.postId !== target.postId) {
      throw new RedditFetchError(
        'moved',
        'That Reddit thread was moved or removed. Open the current thread URL and try again.',
        { status: res.status, url: res.url || urlString, retryable: false },
      );
    }
  }

  if (html) {
    throw new RedditFetchError(
      'captcha',
      'Reddit returned a captcha page instead of JSON. Open the thread in a browser tab and try again.',
      { status: res.status, url: res.url || urlString, retryable: true },
    );
  }

  const trimmed = text.trim();
  const looksJson = trimmed.startsWith('[') || trimmed.startsWith('{');
  if (!contentType.includes('json') && !looksJson) {
    throw new RedditFetchError(
      'not_json',
      'Reddit did not return JSON for this thread. It may be blocked or require a login.',
      { status: res.status, url: res.url || urlString, retryable: false },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    throw new RedditFetchError('invalid_json', 'Reddit returned malformed JSON.', {
      status: res.status,
      url: res.url || urlString,
      retryable: false,
      cause: error,
    });
  }

  const validated = RedditPostResponseSchema.safeParse(parsed);
  if (!validated.success) {
    throw new RedditFetchError(
      'schema_error',
      'Reddit returned JSON in an unexpected shape. The site may have changed.',
      {
        status: res.status,
        url: res.url || urlString,
        retryable: false,
        cause: validated.error,
      },
    );
  }

  return validated.data;
}

/**
 * Follow a `/r/{subreddit}/s/{token}` share link and return the canonical post
 * identity. Reddit answers share links with a redirect to the real thread.
 */
export async function resolveRedditShareLink(
  shareUrl: URL | string,
  ctx: FetchContext = {},
): Promise<RedditUrlInfo> {
  const fetchFn = ctx.fetch ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new RedditFetchError('network_error', 'No fetch implementation is available.');
  }

  const url = shareUrl instanceof URL ? shareUrl : new URL(shareUrl);
  let res: Response;
  try {
    res = await fetchFn(url, {
      signal: ctx.signal,
      credentials: 'same-origin',
      redirect: 'follow',
      headers: { Accept: 'text/html,application/xhtml+xml' },
    });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw new RedditFetchError('network_error', 'Could not resolve the Reddit share link.', {
      url: url.toString(),
      retryable: true,
      cause: error,
    });
  }

  const finalUrl = res.url ? RedditUrl.parse(res.url) : null;
  if (!finalUrl?.postId) {
    throw new RedditFetchError(
      'share_unresolved',
      'Reddit did not redirect this share link to a thread.',
      { status: res.status, url: res.url || url.toString(), retryable: false },
    );
  }

  return finalUrl;
}
