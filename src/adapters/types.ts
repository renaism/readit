/**
 * Site-agnostic contracts shared by every adapter and by the rest of the
 * pipeline. Nothing outside `src/adapters/<site>/` should know about a
 * site-specific JSON shape.
 */

export interface FetchContext {
  /** Aborts in-flight requests when the page/overlay goes away. */
  signal?: AbortSignal;
  /** Optional fetch implementation for tests and background fallbacks. */
  fetch?: typeof fetch;
  /** Origin to use for same-origin requests (defaults to the page origin). */
  origin?: string;
}

export interface NormalizedThread {
  source: {
    site: string;
    url: string;
    title: string;
    author?: string;
    createdAt?: string;
    community?: string;
    flair?: string[];
  };
  root: PostNode;
  /** Flattened depth-first. Parents appeared earlier in the walk. */
  comments: PostNode[];
  stats?: {
    score?: number;
    commentCount?: number;
    locked?: boolean;
    nsfw?: boolean;
  };
  warnings?: string[];
}

export interface PostNode {
  id: string;
  parentId?: string;
  depth: number;
  author?: string;
  createdAt?: string;
  score?: number;
  bodyMarkdown: string;
  isOP?: boolean;
  isDeleted?: boolean;
  /** Reddit's `distinguished` value: "moderator", "admin", "special", ... */
  distinguished?: string;
  /** Comment was hidden by Reddit's crowd-control system. */
  collapsedBecauseCrowdControl?: boolean;
  /** Child IDs, allowing tree reconstruction from the flattened list. */
  children?: string[];
  permalink?: string;
}

export interface SiteAdapter<TRaw = unknown> {
  /** Stable identifier, e.g. "reddit". */
  id: string;
  /** Whether this adapter can handle the given URL. */
  matches(url: URL): boolean;
  /** Stable cache key for a thread. */
  getThreadKey(url: URL): string;
  /** Fetch the site's raw thread representation. */
  fetchThread(url: URL, ctx: FetchContext): Promise<TRaw>;
  /** Convert the raw representation into the normalized model. */
  normalize(raw: TRaw, url: URL): NormalizedThread;
}
