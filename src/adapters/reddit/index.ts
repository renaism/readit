import type { FetchContext, SiteAdapter } from '../types';
import { fetchRedditJson, RedditUrl, type RedditUrlInfo, resolveRedditShareLink } from './fetch';
import { type NormalizeOptions, normalize } from './normalize';
import type { RedditPostResponse } from './schema';

export class RedditAdapter implements SiteAdapter<RedditPostResponse> {
  readonly id = 'reddit';

  constructor(private readonly options: NormalizeOptions = {}) {}

  matches(url: URL): boolean {
    return RedditUrl.parse(url) !== null;
  }

  getThreadKey(url: URL): string {
    const info = RedditUrl.parse(url);
    if (!info) {
      return '';
    }
    if (info.postId) {
      return info.postId;
    }
    return `share:${info.subreddit ?? ''}/${info.shareToken ?? ''}`;
  }

  async fetchThread(url: URL, ctx: FetchContext = {}): Promise<RedditPostResponse> {
    const info = RedditUrl.parse(url);
    if (!info) {
      throw new Error(`Not a Reddit thread URL: ${url.toString()}`);
    }

    const resolved: RedditUrlInfo = info.isShare ? await resolveRedditShareLink(url, ctx) : info;
    if (!resolved.postId) {
      throw new Error('Could not resolve the Reddit post ID');
    }

    return fetchRedditJson(
      {
        postId: resolved.postId,
        subreddit: resolved.subreddit,
        origin: ctx.origin ?? url.origin,
      },
      ctx,
    );
  }

  normalize(raw: RedditPostResponse, url: URL) {
    return normalize(raw, url, this.options);
  }
}

export const redditAdapter = new RedditAdapter();

export {
  fetchRedditJson,
  RedditFetchError,
  RedditUrl,
  resolveRedditShareLink,
} from './fetch';
export { normalize, normalizeComments, normalizePost, sanitizeMarkdown } from './normalize';
export type {
  RedditComment,
  RedditCommentListing,
  RedditMoreChildren,
  RedditPost,
  RedditPostListing,
  RedditPostResponse,
} from './schema';
