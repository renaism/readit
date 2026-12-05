# M1 — Reddit Adapter

> Implement the `SiteAdapter` for Reddit: URL detection, `.json` fetching, Zod schemas, comment-tree normalization, and caching. Deliver a `RedditAdapter` that can be registered in the registry and returns a `NormalizedThread` from any Reddit post URL.

## 1. URL detection and canonicalization

- [ ] `src/adapters/reddit/fetch.ts` — `RedditUrl` module:
  - [ ] Parse the URL and extract `subreddit`, `postId`, `slug` from path patterns:
    - `www.reddit.com / r/{subreddit} / comments / {postId} / {slug}`
    - `old.reddit.com / r/{subreddit} / comments / {postId} / {slug}`
    - `reddit.com / r/{subreddit} / comments / {postId} / {slug}`
    - Subdomains like `new.reddit.com`, `sh.reddit.com`, `amp.reddit.com`
  - [ ] Strip query string, hash fragment, and trailing slash.
  - [ ] Return `null` (no match) for non-post paths: front page, user pages, search, subreddit listings, wiki, mod queues.
  - [ ] Detect `/r/{subreddit}/s/{token}` share links and resolve the redirect target before building `.json` URL.
- [ ] `matches(url: URL): boolean` — calls `RedditUrl.parse` and returns `true` if `postId` is present.
- [ ] `getThreadKey(url: URL): string` — returns the canonical post ID string for cache lookups.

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

- [ ] `src/adapters/reddit/schema.ts`:
  - [ ] `RedditPostListing` — the `t3` listing object (outer wrapper with `data.children[0].data`).
    - Fields: `id`, `title`, `selftext`, `author`, `created_utc`, `score`, `permalink`, `subreddit`, `subreddit_subscribers`, `upvote_ratio`, `over_18`, `locked`, `stickied`, `link_flair_text`, `is_self`, `num_comments`, `url` (for crossposts), `domain`.
    - All optional via `.partial()` + `.passthrough()`.
  - [ ] `RedditComment` — the `t1` comment object inside a listing.
    - Fields: `id`, `parent_id`, `body`, `author`, `created_utc`, `score`, `permalink`, `is_submitter`, `distinguished`, `stickied`, `depth`, `replies` (a listing or empty string `""`), `collapsed`, `collapsed_because_crowd_control`, `gildings`.
    - Allow `author` to be `"[deleted]"` or `null`.
  - [ ] `RedditMoreChildren` — the `more` stub.
    - Fields: `id`, `parent_id`, `depth`, `children` (array of comment IDs).
  - [ ] `RedditPostResponse` — top-level `[RedditPostListing, RedditCommentListing]` (Zod tuple).
  - [ ] All schemas use `.passthrough()` so unknown fields don't cause validation failures.
- [ ] Write unit tests that validate known-good JSON fixtures (see §7).

## 3. Fetching with error handling and caching

- [ ] `src/adapters/reddit/fetch.ts`:
  - [ ] `fetchRedditJson(postId: string, signal: AbortSignal): Promise<RedditPostResponse>`:
    - Build URL: `https://${currentOrigin}/r/${subreddit}/comments/${postId}.json`.
    - Append `?raw_json=1&limit=500&sort=top`.
    - Fetch with `credentials: "same-origin"` and `Accept: application/json` header.
    - If `res.ok` and `content-type` includes `json`, parse via Zod.
    - If `res.status === 403` or `429`, throw typed error with retry info.
    - If `res.status === 404` or `res.redirected`, handle deleted/moved posts.
    - If content is HTML (e.g. Cloudflare challenge), surface a clear "Reddit returned a captcha page" message.
  - [ ] Call `getThreadKey` and use an in-memory `Map<string, { data, ts }>` cache with 10-minute TTL.
  - [ ] Debounce: if a fetch for the same post ID is in-flight, await the existing promise instead of starting a new one.
- [ ] `FetchContext` implementation:
  - [ ] Pass `AbortSignal` from the content script.
  - [ ] Pass browserless-friendly `fetch` (WXT's `browser.fetch` or native content-script fetch).

## 4. Normalizing post + comment tree

- [ ] `src/adapters/reddit/normalize.ts`:
  - [ ] `normalizePost(listing: RedditPostListing, url: URL): NormalizedThread`:
    - Extract `source.title`, `source.author`, `source.createdAt`, `source.community` (subreddit), `source.site` (`"reddit"`).
    - Set `source.url` to canonical Reddit URL.
    - Build `root: PostNode` from the post data: `selftext` → `bodyMarkdown`, `score`, `permalink`, `isOP: true`.
    - Set `stats.score`, `stats.commentCount`, `stats.locked`, `stats.nsfw`.
  - [ ] `normalizeComments(commentListing: RedditCommentListing): PostNode[]`:
    - Walk the comment tree **iteratively** using a stack (avoid recursion for deep threads).
    - For each `t1` comment: flatten into `PostNode` with `id`, `parentId`, `depth`, `bodyMarkdown`, `score`, `author`, `isOP`, `permalink`, `createdAt`.
    - For `more` stubs: push a `PostNode` with `isDeleted: true` and a warning body like `"[+N more comments not loaded]"`.
    - For nested `replies` listings: descend into them (same iterative loop).
    - Track `children` arrays for tree reconstruction on each node.
    - Assign `parentId` by the parent's comment ID (not the `t3_` post ID — use `root.id` for top-level replies).
  - [ ] `normalize(raw: RedditPostResponse, url: URL): NormalizedThread` — combines `normalizePost` and `normalizeComments`.
  - [ ] Edge cases:
    - `[deleted]` / `[removed]` body: set `isDeleted: true`, preserve `depth` and `parentId`, keep children.
    - `AutoModerator` author: drop the comment body but keep child comments.
    - Score `hidden` or `null`: treat as `null` (don't show in output).
    - Empty `selftext`: keep `bodyMarkdown` as empty string.
    - Crosspost (`is_self: false` domain): store the linked URL in `source.flair` or a dedicated field.

## 5. Sanitization and noise rules

- [ ] Strip zero-width characters (U+200B, U+200C, U+200D, U+FEFF) from all body text.
- [ ] Collapse multiple consecutive blank lines into a single blank line.
- [ ] Preserve Markdown code blocks (don't normalize whitespace inside `` ``` `` fences).
- [ ] Remove empty comments (`bodyMarkdown.trim() === ""` and `isDeleted === false`).
- [ ] Remove `AutoModerator` posts (but keep replies).
- [ ] Remove comments below a minimum length threshold (configurable, default ~10 chars) unless `isOP`.

## 6. Adapter class

- [ ] `src/adapters/reddit/index.ts`:
  - [ ] Create `RedditAdapter implements SiteAdapter<RedditPostResponse>`:
    - `id = "reddit"`
    - `matches(url)` — delegates to `RedditUrl.parse`
    - `getThreadKey(url)` — returns canonical post ID
    - `fetchThread(url, ctx)` — calls `fetchRedditJson`
    - `normalize(raw, url)` — calls `normalize`
  - [ ] Export singleton `redditAdapter`.
- [ ] Register `redditAdapter` in `src/adapters/registry.ts`:
  - [ ] Import and call `registry.register(redditAdapter)` at module init.

## 7. Fixtures and tests

- [ ] `tests/fixtures/reddit/`:
  - [ ] `short-thread.json` — a typical AskReddit post with ~10 top-level comments.
  - [ ] `nested-thread.json` — a post with deep nesting (5+ levels) and `replies` listings.
  - [ ] `deleted-comments.json` — a post with `[deleted]` comments that have children.
  - [ ] `locked-post.json` — a locked/archived post.
  - [ ] `more-stubs.json` — a post with `more` comment stubs.
  - [ ] `long-post.json` — a post with a very long selftext (>5000 chars).
  - [ ] `empty-comments.json` — a post with only deleted/removed/empty comments.
  - [ ] `nsfw-tagged.json` — a post with `over_18: true`.
  - [ ] `crosspost.json` — a crosspost.
  - [ ] `malformed.json` — deliberately missing fields to test schema tolerance.
- [ ] `tests/reddit-normalize.test.ts`:
  - [ ] Each fixture: load JSON, pass through Zod schema, normalize, assert structure.
  - [ ] Assert `NormalizedThread` shape matches the spec.
  - [ ] Assert specific IDs, scores, depths, parent-child relationships.
  - [ ] Assert deleted comments are marked but children preserved.
  - [ ] Assert top-level comments have `parentId` set to the root post ID.
  - [ ] Assert `more` stubs produce warning nodes.
  - [ ] Assert `bodyMarkdown` preserves formatting (bold, links, code).
  - [ ] Assert zero-width characters are stripped.
  - [ ] Assert `AutoModerator` body is cleared.
- [ ] `tests/reddit-url.test.ts`:
  - [ ] All URL test vectors from §1 pass.
  - [ ] Non-post URLs return `null`.
  - [ ] Share-link detection returns match but needs redirect resolution.

## 8. Integration into the content script

- [ ] Update `src/entrypoints/content.tsx`:
  - [ ] On action click → `detectAdapter(url)` → if Reddit → call `adapter.fetchThread(url, ctx)` → `adapter.normalize(raw, url)`.
  - [ ] Log the normalized thread structure for manual inspection (temporary, remove before M2).
  - [ ] Show a confirmation in the overlay: "ReadIt — parsed N comments from r/subreddit" with a "Continue" button (to be wired in M2/M3).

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