# M1 — Reddit Adapter

> Implement the `SiteAdapter` for Reddit: URL detection, `.json` fetching, Zod schemas, comment-tree normalization, and caching. Deliver a `RedditAdapter` that can be registered in the registry and returns a `NormalizedThread` from any Reddit post URL.

## 1. URL detection and canonicalization

- [x] `src/adapters/reddit/fetch.ts` — `RedditUrl` module:
  - [x] Parse the URL and extract `subreddit`, `postId`, `slug` from path patterns:
    - `www.reddit.com / r/{subreddit} / comments / {postId} / {slug}`
    - `old.reddit.com / r/{subreddit} / comments / {postId} / {slug}`
    - `reddit.com / r/{subreddit} / comments / {postId} / {slug}`
    - Subdomains like `new.reddit.com`, `sh.reddit.com`, `amp.reddit.com`
  - [x] Strip query string, hash fragment, and trailing slash.
  - [x] Return `null` (no match) for non-post paths: front page, user pages, search, subreddit listings, wiki, mod queues.
  - [x] Detect `/r/{subreddit}/s/{token}` share links and resolve the redirect target before building `.json` URL.
- [x] `matches(url: URL): boolean` — calls `RedditUrl.parse` and returns `true` if `postId` is present.
- [x] `getThreadKey(url: URL): string` — returns the canonical post ID string for cache lookups.

### Test vectors

| Input URL | Expected |
|---|---|
| `https://www.reddit.com/r/programming/comments/abc123/some_post_title/` | Match, postId `abc123` |
| `https://old.reddit.com/r/programming/comments/abc123/some_post_title/` | Match, postId `abc123` |
| `https://reddit.com/r/programming/comments/abc123/` | Match, postId `abc123` |
| `https://www.reddit.com/r/programming/` | No match |
| `https://www.reddit.com/user/spez/` | No match |
| `https://www.reddit.com/r/programming/comments/abc123/some_post_title/?sort=top` | Match, strip query |
| `https://www.reddit.com/r/programming/s/sometoken` | Match, share-link path (requires resolving redirect) |

## 2. Zod schemas for the Reddit JSON response

- [x] `src/adapters/reddit/schema.ts`:
  - [x] `RedditPostListing` — the `t3` listing object (outer wrapper with `data.children[0].data`).
    - Fields: `id`, `title`, `selftext`, `author`, `created_utc`, `score`, `permalink`, `subreddit`, `subreddit_subscribers`, `upvote_ratio`, `over_18`, `locked`, `stickied`, `link_flair_text`, `is_self`, `num_comments`, `url` (for crossposts), `domain`.
    - All optional via `.partial()` + `.passthrough()`.
  - [x] `RedditComment` — the `t1` comment object inside a listing.
    - Fields: `id`, `parent_id`, `body`, `author`, `created_utc`, `score`, `permalink`, `is_submitter`, `distinguished`, `stickied`, `depth`, `replies` (a listing or empty string `""`), `collapsed`, `collapsed_because_crowd_control`, `gildings`.
    - Allow `author` to be `"[deleted]"` or `null`.
  - [x] `RedditMoreChildren` — the `more` stub.
    - Fields: `id`, `parent_id`, `depth`, `children` (array of comment IDs).
  - [x] `RedditPostResponse` — top-level `[RedditPostListing, RedditCommentListing]` (Zod tuple).
  - [x] All schemas use `.passthrough()` so unknown fields don't cause validation failures.
- [x] Write unit tests that validate known-good JSON fixtures (see §7).

## 3. Fetching with error handling and caching

- [x] `src/adapters/reddit/fetch.ts`:
  - [x] `fetchRedditJson(postId: string, signal: AbortSignal): Promise<RedditPostResponse>`:
    - Build URL: `https://${currentOrigin}/r/${subreddit}/comments/${postId}.json`.
    - Append `?raw_json=1&limit=500&sort=top`.
    - Fetch with `credentials: "same-origin"` and `Accept: application/json` header.
    - If `res.ok` and `content-type` includes `json`, parse via Zod.
    - If `res.status === 403` or `429`, throw typed error with retry info.
    - If `res.status === 404` or `res.redirected`, handle deleted/moved posts.
    - If content is HTML (e.g. Cloudflare challenge), surface a clear "Reddit returned a captcha page" message.
  - [x] Call `getThreadKey` and use an in-memory `Map<string, { data, ts }>` cache with 10-minute TTL.
  - [x] Debounce: if a fetch for the same post ID is in-flight, await the existing promise instead of starting a new one.
- [x] `FetchContext` implementation:
  - [x] Pass `AbortSignal` from the content script.
  - [x] Pass browserless-friendly `fetch` (WXT's `browser.fetch` or native content-script fetch).

## 4. Normalizing post + comment tree

- [x] `src/adapters/reddit/normalize.ts`:
  - [x] `normalizePost(listing: RedditPostListing, url: URL): NormalizedThread`:
    - Extract `source.title`, `source.author`, `source.createdAt`, `source.community` (subreddit), `source.site` (`"reddit"`).
    - Set `source.url` to canonical Reddit URL.
    - Build `root: PostNode` from the post data: `selftext` → `bodyMarkdown`, `score`, `permalink`, `isOP: true`.
    - Set `stats.score`, `stats.commentCount`, `stats.locked`, `stats.nsfw`.
  - [x] `normalizeComments(commentListing: RedditCommentListing): PostNode[]`:
    - Walk the comment tree **iteratively** using a stack (avoid recursion for deep threads).
    - For each `t1` comment: flatten into `PostNode` with `id`, `parentId`, `depth`, `bodyMarkdown`, `score`, `author`, `isOP`, `permalink`, `createdAt`.
    - For `more` stubs: push a `PostNode` with `isDeleted: true` and a warning body like `"[+N more comments not loaded]"`.
    - For nested `replies` listings: descend into them (same iterative loop).
    - Track `children` arrays for tree reconstruction on each node.
    - Assign `parentId` by the parent's comment ID (not the `t3_` post ID — use `root.id` for top-level replies).
  - [x] `normalize(raw: RedditPostResponse, url: URL): NormalizedThread` — combines `normalizePost` and `normalizeComments`.
  - [x] Edge cases:
    - `[deleted]` / `[removed]` body: set `isDeleted: true`, preserve `depth` and `parentId`, keep children.
    - `AutoModerator` author: drop the comment body but keep child comments.
    - Score `hidden` or `null`: treat as `null` (don't show in output).
    - Empty `selftext`: keep `bodyMarkdown` as empty string.
    - Crosspost (`is_self: false` domain): store the linked URL in `source.flair` or a dedicated field.

## 5. Sanitization and noise rules

- [x] Strip zero-width characters (U+200B, U+200C, U+200D, U+FEFF) from all body text.
- [x] Collapse multiple consecutive blank lines into a single blank line.
- [x] Preserve Markdown code blocks (don't normalize whitespace inside `` ``` `` fences).
- [x] Remove empty comments (`bodyMarkdown.trim() === ""` and `isDeleted === false`).
- [x] Remove `AutoModerator` posts (but keep replies).
- [x] Remove comments below a minimum length threshold (configurable, default ~10 chars) unless `isOP`.

## 6. Adapter class

- [x] `src/adapters/reddit/index.ts`:
  - [x] Create `RedditAdapter implements SiteAdapter<RedditPostResponse>`:
    - `id = "reddit"`
    - `matches(url)` — delegates to `RedditUrl.parse`
    - `getThreadKey(url)` — returns canonical post ID
    - `fetchThread(url, ctx)` — calls `fetchRedditJson`
    - `normalize(raw, url)` — calls `normalize`
  - [x] Export singleton `redditAdapter`.
- [x] Register `redditAdapter` in `src/adapters/registry.ts`:
  - [x] Import and call `registry.register(redditAdapter)` at module init.

## 7. Fixtures and tests

- [x] `tests/fixtures/reddit/`:
  - [x] `short-thread.json` — a typical AskReddit post with ~10 top-level comments.
  - [x] `nested-thread.json` — a post with deep nesting (5+ levels) and `replies` listings.
  - [x] `deleted-comments.json` — a post with `[deleted]` comments that have children.
  - [x] `locked-post.json` — a locked/archived post.
  - [x] `more-stubs.json` — a post with `more` comment stubs.
  - [x] `long-post.json` — a post with a very long selftext (>5000 chars).
  - [x] `empty-comments.json` — a post with only deleted/removed/empty comments.
  - [x] `nsfw-tagged.json` — a post with `over_18: true`.
  - [x] `crosspost.json` — a crosspost.
  - [x] `malformed.json` — deliberately missing fields to test schema tolerance.
- [x] `tests/reddit-normalize.test.ts`:
  - [x] Each fixture: load JSON, pass through Zod schema, normalize, assert structure.
  - [x] Assert `NormalizedThread` shape matches the spec.
  - [x] Assert specific IDs, scores, depths, parent-child relationships.
  - [x] Assert deleted comments are marked but children preserved.
  - [x] Assert top-level comments have `parentId` set to the root post ID.
  - [x] Assert `more` stubs produce warning nodes.
  - [x] Assert `bodyMarkdown` preserves formatting (bold, links, code).
  - [x] Assert zero-width characters are stripped.
  - [x] Assert `AutoModerator` body is cleared.
- [x] `tests/reddit-url.test.ts`:
  - [x] All URL test vectors from §1 pass.
  - [x] Non-post URLs return `null`.
  - [x] Share-link detection returns match but needs redirect resolution.

## 8. Integration into the content script

- [x] Update `src/entrypoints/content.tsx`:
  - [x] On action click → `detectAdapter(url)` → if Reddit → call `adapter.fetchThread(url, ctx)` → `adapter.normalize(raw, url)`.
  - [x] Log the normalized thread structure for manual inspection (temporary, remove before M2).
  - [x] Show a confirmation in the overlay: "ReadIt — parsed N comments from r/subreddit" with a "Continue" button (to be wired in M2/M3).

## Deliverables

- Complete Reddit adapter (fetch, schema, normalize, URL detection).
- Registered in the adapter registry.
- 10+ fixtures covering edge cases.
- Passing test suite for URL parsing, normalization, schema validation.
- Content script that fetches + normalizes on button click and shows a status overlay.

## Dependencies to install

| Package | Purpose |
|---|---|
| `zod` | (already in M0) JSON validation schemas |