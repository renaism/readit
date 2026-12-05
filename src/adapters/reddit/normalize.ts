import type { NormalizedThread, PostNode } from '../types';
import { RedditUrl } from './fetch';
import {
  type RedditCommentListing,
  RedditCommentListingSchema,
  type RedditCommentThing,
  type RedditPostListing,
  type RedditPostResponse,
} from './schema';

const ZERO_WIDTH_RE = /[\u200b-\u200d\u2060\ufeff]/gi;
const DELETED_BODIES = new Set(['[deleted]', '[removed]']);
const DEFAULT_MIN_COMMENT_LENGTH = 10;

export interface NormalizeOptions {
  /** Drop non-OP comments shorter than this many characters (default 10). */
  minCommentLength?: number;
}

interface CommentData {
  id?: string;
  parent_id?: string;
  body?: string;
  author?: string | null;
  created_utc?: number;
  score?: number | null;
  permalink?: string;
  is_submitter?: boolean;
  depth?: number;
  distinguished?: string | null;
  collapsed_because_crowd_control?: boolean;
  replies?: unknown;
  children?: string[];
}

interface CommentFrame {
  kind?: string;
  data: CommentData;
  parentId: string;
  depth: number;
}

/**
 * Normalize Reddit Markdown without touching code fences:
 * - strip zero-width characters
 * - normalize CRLF
 * - collapse runs of blank lines to a single blank line
 * - trim trailing whitespace outside fenced code blocks
 */
export function sanitizeMarkdown(body: string): string {
  if (!body) {
    return '';
  }

  const normalized = body.replace(/\r\n?/g, '\n').replace(ZERO_WIDTH_RE, '');
  const lines = normalized.split('\n');
  const output: string[] = [];
  let inFence = false;
  let blankRun = 0;

  for (const line of lines) {
    const fence = /^\s*(```|~~~)/.test(line);
    if (fence) {
      inFence = !inFence;
      output.push(line);
      blankRun = 0;
      continue;
    }

    if (inFence) {
      output.push(line);
      continue;
    }

    if (line.trim() === '') {
      blankRun += 1;
      if (blankRun > 1) {
        continue;
      }
      output.push('');
      continue;
    }

    blankRun = 0;
    output.push(line.replace(/[ \t]+$/, ''));
  }

  return output.join('\n').trim();
}

function toIsoString(createdUtc: number | undefined): string | undefined {
  if (typeof createdUtc !== 'number' || !Number.isFinite(createdUtc)) {
    return undefined;
  }

  const date = new Date(createdUtc * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function uniqueId(used: Set<string>, base: string | undefined, fallback: string): string {
  const candidate = base && base.length > 0 && base !== '_' ? base : fallback;
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }

  let suffix = 2;
  while (used.has(`${candidate}-${suffix}`)) {
    suffix += 1;
  }
  const id = `${candidate}-${suffix}`;
  used.add(id);
  return id;
}

function readReplies(data: CommentData): RedditCommentThing[] {
  if (typeof data.replies !== 'object' || data.replies === null) {
    return [];
  }

  const parsed = RedditCommentListingSchema.safeParse(data.replies);
  return parsed.success ? (parsed.data.data?.children ?? []) : [];
}

function pushReplies(
  stack: CommentFrame[],
  replies: RedditCommentThing[],
  parentId: string,
  depth: number,
): void {
  for (let index = replies.length - 1; index >= 0; index -= 1) {
    const thing = replies[index];
    if (!thing) {
      continue;
    }
    stack.push({
      kind: thing.kind,
      data: thing.data as CommentData,
      parentId,
      depth,
    });
  }
}

function isMoreStub(frame: CommentFrame): boolean {
  return frame.kind === 'more' || Array.isArray(frame.data.children);
}

function appendChild(node: PostNode | undefined, childId: string): void {
  if (!node) {
    return;
  }
  node.children ??= [];
  node.children.push(childId);
}

/**
 * Build the normalized post/source part of a thread. Comments are attached by
 * {@link normalize}.
 */
export function normalizePost(listing: RedditPostListing, url: URL): NormalizedThread {
  const post = listing.data?.children?.[0]?.data;
  if (!post) {
    throw new Error('Reddit response did not include a post (t3) object');
  }

  const parsedUrl = RedditUrl.parse(url);
  const id = post.id ?? parsedUrl?.postId ?? 'root';
  const subreddit = post.subreddit ?? parsedUrl?.subreddit;
  const canonical = RedditUrl.canonical({
    subreddit,
    postId: id,
    slug: parsedUrl?.slug,
    isShare: false,
  });

  const author = post.author && post.author !== '[deleted]' ? post.author : undefined;
  const title = post.title?.trim() || '(untitled Reddit post)';
  const flair: string[] = [];
  const flairText = post.link_flair_text?.trim();
  if (flairText) {
    flair.push(flairText);
  }
  if (post.is_self === false && post.url && post.url !== canonical) {
    // Link posts and crossposts: preserve the external target for later use.
    flair.push(post.url);
  }

  const root: PostNode = {
    id,
    depth: 0,
    bodyMarkdown: sanitizeMarkdown(post.selftext ?? ''),
    isOP: true,
  };
  root.author = author;
  root.permalink =
    post.permalink ?? (subreddit ? `/r/${subreddit}/comments/${id}` : `/comments/${id}`);
  const createdAt = toIsoString(post.created_utc);
  if (createdAt) {
    root.createdAt = createdAt;
  }
  if (typeof post.score === 'number') {
    root.score = post.score;
  }

  const stats: NonNullable<NormalizedThread['stats']> = {};
  if (typeof post.score === 'number') {
    stats.score = post.score;
  }
  if (typeof post.num_comments === 'number') {
    stats.commentCount = post.num_comments;
  }
  if (typeof post.locked === 'boolean') {
    stats.locked = post.locked;
  }
  if (typeof post.over_18 === 'boolean') {
    stats.nsfw = post.over_18;
  }

  const thread: NormalizedThread = {
    source: {
      site: 'reddit',
      url: canonical,
      title,
      community: subreddit ? `r/${subreddit}` : undefined,
      author,
      createdAt,
    },
    root,
    comments: [],
  };

  if (flair.length > 0) {
    thread.source.flair = flair;
  }
  if (Object.keys(stats).length > 0) {
    thread.stats = stats;
  }

  return thread;
}

/**
 * Flatten Reddit's nested comment listings into depth-first `PostNode`s.
 * The walk is iterative so very deep threads cannot overflow the call stack.
 *
 * Top-level comments receive `rootId` as their parent. `more` stubs become
 * warning nodes instead of being silently dropped.
 */
export function normalizeComments(
  commentListing: RedditCommentListing,
  rootId = 'root',
  options: NormalizeOptions = {},
): PostNode[] {
  const minCommentLength = options.minCommentLength ?? DEFAULT_MIN_COMMENT_LENGTH;
  const comments: PostNode[] = [];
  const nodesById = new Map<string, PostNode>();
  const usedIds = new Set<string>();
  let moreCount = 0;

  const stack: CommentFrame[] = [];
  const topLevel = commentListing.data?.children ?? [];
  for (let index = topLevel.length - 1; index >= 0; index -= 1) {
    const thing = topLevel[index];
    if (!thing) {
      continue;
    }
    stack.push({
      kind: thing.kind,
      data: thing.data as CommentData,
      parentId: rootId,
      depth: 1,
    });
  }

  while (stack.length > 0) {
    const frame = stack.pop();
    if (!frame) {
      break;
    }

    const { data, parentId } = frame;
    const depth = typeof data.depth === 'number' ? data.depth : frame.depth;

    if (isMoreStub(frame)) {
      const count = data.children?.length ?? 0;
      const id = uniqueId(usedIds, data.id, `more-${parentId}-${moreCount}`);
      moreCount += 1;
      const node: PostNode = {
        id,
        parentId,
        depth,
        bodyMarkdown: `[+${count} more comments not loaded]`,
        isDeleted: true,
      };
      comments.push(node);
      nodesById.set(id, node);
      appendChild(parentId === rootId ? undefined : nodesById.get(parentId), id);
      continue;
    }

    const rawBody = typeof data.body === 'string' ? data.body : '';
    const normalizedBody = rawBody.trim().toLowerCase();
    const isDeletedBody = DELETED_BODIES.has(normalizedBody);
    const isAutoModerator = data.author?.toLowerCase() === 'automoderator';
    const isOP = data.is_submitter === true;
    const replies = readReplies(data);
    const hasReplies = replies.length > 0;

    let body = isDeletedBody || isAutoModerator ? '' : sanitizeMarkdown(rawBody);
    let isDeleted = isDeletedBody || isAutoModerator;

    if (!isDeleted && body.trim().length === 0) {
      if (!hasReplies) {
        // Empty leaf comment: drop it entirely.
        continue;
      }
      // Keep a placeholder so the reply chain still makes sense.
      isDeleted = true;
      body = '';
    }

    if (!isDeleted && !isOP && body.trim().length < minCommentLength) {
      if (!hasReplies) {
        // Low-value chatter: drop leaves, but never drop a whole subtree.
        continue;
      }
    }

    const id = uniqueId(usedIds, data.id, `comment-${comments.length}`);
    const node: PostNode = {
      id,
      parentId,
      depth,
      bodyMarkdown: body,
    };

    if (data.author && data.author !== '[deleted]') {
      node.author = data.author;
    }
    if (typeof data.score === 'number') {
      node.score = data.score;
    }
    const createdAt = toIsoString(data.created_utc);
    if (createdAt) {
      node.createdAt = createdAt;
    }
    if (data.permalink) {
      node.permalink = data.permalink;
    }
    if (isOP) {
      node.isOP = true;
    }
    if (isDeleted) {
      node.isDeleted = true;
    }
    if (data.distinguished) {
      node.distinguished = data.distinguished;
    }
    if (data.collapsed_because_crowd_control === true) {
      node.collapsedBecauseCrowdControl = true;
    }

    comments.push(node);
    nodesById.set(id, node);
    appendChild(parentId === rootId ? undefined : nodesById.get(parentId), id);

    pushReplies(stack, replies, id, depth + 1);
  }

  return comments;
}

function collectWarnings(comments: PostNode[]): string[] {
  const warnings: string[] = [];
  let hidden = 0;
  let stubs = 0;

  for (const comment of comments) {
    const match = /^\[\+(\d+) more comments not loaded\]$/.exec(comment.bodyMarkdown);
    if (match) {
      stubs += 1;
      hidden += Number(match[1] ?? 0);
    }
  }

  if (hidden > 0) {
    warnings.push(`${hidden} additional comment${hidden === 1 ? '' : 's'} not loaded`);
  } else if (stubs > 0) {
    warnings.push('Some additional comments were not loaded');
  }

  return warnings;
}

/** Convert a validated Reddit post response into the site-agnostic model. */
export function normalize(
  raw: RedditPostResponse,
  url: URL,
  options: NormalizeOptions = {},
): NormalizedThread {
  const [postListing, commentListing] = raw;
  const thread = normalizePost(postListing, url);
  const comments = normalizeComments(commentListing, thread.root.id, options);

  thread.comments = comments;
  thread.root.children = comments
    .filter((comment) => comment.parentId === thread.root.id)
    .map((comment) => comment.id);

  const warnings = collectWarnings(comments);
  if (warnings.length > 0) {
    thread.warnings = warnings;
  }

  return thread;
}
