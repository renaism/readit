# M6 — Future

> Post-MVP features that extend ReadIt's capability beyond the initial Reddit + single-model scope. These are not scheduled for the initial release but are kept as documented design targets.

---

## 1. Map-reduce for huge threads

When a thread is too large for even budgeted selection (>40% dropped or absolute comment count > 1000), switch from single-prompt to a map-reduce strategy.

- [ ] **Chunking**: split the comment list into chunks of ~3000 tokens each, preserving ancestry chains within each chunk (don't orphan nested replies).
- [ ] **Map phase**: for each chunk, call the LLM with a prompt instructing it to extract:
  - Key claims and facts.
  - Relevant details and data points.
  - Caveats, disagreements, uncertainties.
  - Open questions.
  - Useful links.
  Output as structured notes, not prose.
- [ ] **Reduce phase**: combine chunk summaries + OP into a single final article prompt.
- [ ] Handling: run map chunks concurrently if the API key provider allows parallel requests (with rate-limit awareness). Combine results in order.
- [ ] Enforce a maximum number of map rounds (e.g. 5) to cap token spend.
- [ ] Show progress: "Summarizing section 2 of 4…" in the overlay.
- [ ] Estimate: "This thread is very long. ReadIt will summarize it in sections. This uses more tokens than usual."

## 2. Additional site adapters

Each new adapter lives in `src/adapters/{site}/` and implements the `SiteAdapter` interface. No changes to the pipeline or UI are needed beyond registering the adapter.

### 2.1 Hacker News

- [ ] URL detection: `news.ycombinator.com/item?id={id}`, `HN Firebase domain`.
- [ ] Fetch: `https://hacker-news.firebaseio.com/v0/item/{id}.json` (Firebase API, no `.json` suffix needed for the API itself — it returns JSON naturally).
  - Returns a single item for the post, with `kids` array of comment IDs.
  - Fetch each comment individually or use the Algolia HN search API for batch: `https://hn.algolia.com/api/v1/items/{id}`.
  - Prefer Algolia API for MVP HN adapter: returns the full comment tree in one response, CORS-friendly.
- [ ] Schema: `HNItem` (id, title, text, author, points, created_at, children, url, type, parent_id).
- [ ] Normalization: walk the `children` tree recursively, flatten to `PostNode[]`, map `text` → `bodyMarkdown`, `author`, `points` → `score`.
- [ ] Edge cases: deleted comments (`author: null`, `text: "[deleted]"`), dead comments (`dead: true`), jobs/polls (handle or skip gracefully).
- [ ] Fixtures: `tests/fixtures/hn/` with short, nested, deleted, and dead comment fixtures.
- [ ] Tests: URL parsing, normalization, thread structure assertions.

### 2.2 Stack Exchange (Stack Overflow, Super User, etc.)

- [ ] URL detection: `{site}.stackexchange.com/questions/{id}/{slug}`, `stackoverflow.com/questions/{id}/{slug}`, `serverfault.com/questions/{id}/{slug}`, etc.
- [ ] Fetch: `https://api.stackexchange.com/2.3/questions/{id}?order=desc&sort=votes&site={site}&filter=withbody`.
  - Also fetch answers: `/questions/{id}/answers?order=votes&site={site}&filter=withbody`.
  - API returns JSON natively.
  - May need an API key for higher rate limits; support optional key in settings per site.
  - Fallback: parse the page HTML if API is rate-limited.
- [ ] Schema: `StackQuestion` (title, body_markdown, owner, score, answer_count, tags, closed_date, locked_date, accepted_answer_id), `StackAnswer` (body_markdown, is_accepted, owner, score, comments).
- [ ] Normalization: question → root `PostNode`, answers → top-level comments, comments on answers → depth-2 children. Sort answers by score (accepted first + by votes). Include comments.
- [ ] Edge cases: closed/locked questions, deleted answers, community wiki posts.
- [ ] Fixtures and tests.

### 2.3 Discourse

- [ ] URL detection: `{forum}/t/{slug}/{id}`, `{forum}/t/{slug}/{id}/{post_number}`.
- [ ] Fetch: Discourse has a JSON endpoint. `{forum}/t/{id}.json` returns the topic and posts in one response (with `post_stream`). May need `api_key` or be accessible without auth depending on forum settings.
- [ ] Schema: `DiscourseTopic` (title, created_by, created_at, category_id, tags, closed, archived), `DiscoursePost` (cooked, raw, author, created_at, reply_to_post_number, score from likes).
- [ ] Normalization: topic → root, posts → comments with `reply_to_post_number` → `parentId`.
- [ ] Edge cases: private categories (403), deleted posts, hidden posts.

### 2.4 Lobsters

- [ ] URL detection: `lobste.rs/s/{short_id}/{slug}`.
- [ ] Fetch: `https://lobste.rs/s/{short_id}.json` returns post + comments in one response.
- [ ] Normalization: story → root, comments → tree.
- [ ] Edge cases: deleted comments, downvoted comments (score hidden).

### 2.5 XenForo / phpBB (stretch)

These lack standard JSON APIs and may require HTML scraping. Target only after the JSON-based adapters are proven.

- [ ] Use a shared HTML-parsing utility with selectors per-site in a config file.
- [ ] Register a `SiteAdapter` that uses `DOMParser` to extract thread data from rendered HTML.
- [ ] This is substantially more fragile — document all known selectors and version-lock them.

## 3. Style presets and article customization

- [ ] `src/pipeline/prompt.ts` — extend `PromptOptions.style`:
  - [ ] **Explainer** (default): blog-style, TL;DR, H2 sections, further reading.
  - [ ] **How-to guide**: step-by-step instructions, prerequisites, code blocks, troubleshooting.
  - [ ] **Debate brief**: balanced presentation of arguments for and against, caveats, unresolved questions.
  - [ ] **Executive summary**: ~200–400 word bullet-point summary with key takeaways only.
  - [ ] **Technical deep-dive**: in-depth analysis for technical audiences, code snippets, performance numbers, architecture discussion.
- [ ] For each style, craft a distinct system prompt with specific output instructions.
- [ ] Allow custom user instructions textarea in settings (appended to system prompt).
- [ ] Allow selecting output language (default: same as thread language via LLM detection, but override to a specific locale).

## 4. Source-citation view

- [ ] Toggle in overlay: "Show sources" →
  - An annotated view of the article where each claim is hoverable and reveals the source comment (author snippet, permalink).
  - Implemented client-side by diffing the generated article against the source JSON (approximate matching).
  - Stretch goal: ask the LLM to output structured citations inline: `[claim](source_comment_id)`, then resolve to permalinks.

## 5. More provider presets and local-model defaults

- [ ] Add presets for:
  - **Anthropic** (`https://api.anthropic.com/v1`) with native Anthropic streaming API (non-OpenAI-compatible format requires a separate client adapter).
  - **Google Gemini** (`https://generativelanguage.googleapis.com/v1beta/openai/`) — some Google endpoints offer OpenAI compatibility.
  - **Groq** (already covered by OpenAI-compatible).
  - **Together** (already covered by OpenAI-compatible).
  - **Mistral API** (already covered by OpenAI-compatible).
  - **DeepSeek API** (already covered by OpenAI-compatible).
  - **GitHub Models** (already covered by OpenAI-compatible).
- [ ] Anthropic adapter (`src/pipeline/llm/anthropic.ts`):
  - Non-standard streaming format (SSE with `content_block_delta` and `message_delta` events).
  - Need separate SSE parsing.
  - Rate-limit handling (429 retry).
- [ ] Gemini adapter (if not OpenAI-compatible endpoint is used):
  - REST streaming API, different request/response shape.
- [ ] Auto-detect local LLM (Ollama) by pinging `http://localhost:11434/api/tags` and listing available models in the settings dropdown.

## 6. Export and sharing

- [ ] Export as:
  - **Markdown file**: trigger a download via `URL.createObjectURL(new Blob([markdown], { type: "text/markdown" }))`.
  - **HTML file**: rendered article as a self-contained HTML file.
  - **Plain text**: strip Markdown formatting.
- [ ] Share link: generate a URL that opens ReadIt in the recipient's browser with the same thread pre-loaded? Stretch — requires a backend.

## 7. Reading history and bookmarks (client-side only)

- [ ] Store a list of recently generated articles in `browser.storage.local` (title, source URL, date, summary snippet, full article Markdown optionally cached).
- [ ] "History" page in the options UI showing past articles.
- [ ] "Bookmark" button in overlay.
- [ ] "Clear history" option.
- [ ] Respect storage quotas (limit to last 50 articles, warn before pruning).

## 8. Keyboard shortcuts beyond basic

- [ ] `N` — new generation.
- [ ] `C` — copy.
- [ ] `S` — open settings.
- [ ] `R` — regenerate.
- [ ] `Esc` — close.
- [ ] `T` — toggle dark theme.
- [ ] `1`–`4` — switch style preset (future).
- [ ] Configurable keybinds in settings.

## 9. Accessibility improvements

- [ ] Screen reader announcements for state changes (`aria-live="polite"`).
- [ ] Focus indicators that meet WCAG 2.1 AA contrast.
- [ ] High-contrast theme preset.
- [ ] Font-size controls in overlay (smaller/larger).
- [ ] Custom font-family in settings (serif, sans-serif, monospace).
- [ ] Ensure Markdown tables, code blocks, and blockquotes are announced correctly by screen readers.

## 10. Internationalization (i18n)

- [ ] Use `chrome.i18n` / `browser.i18n` for all user-facing strings in the UI and settings page.
- [ ] Default locale: `en-US`.
- [ ] Prepare for community translation contributions (`_locales/` directory).

## 11. Automated E2E tests

- [ ] Playwright script for Chrome:
  - Open extension on a Reddit fixture page.
  - Click toolbar action.
  - Verify overlay appears.
  - (Mock LLM response via intercepted network request.)
  - Wait for generation to complete.
  - Verify article text is rendered.
  - Close overlay.
- [ ] Firefox `web-ext run` + Selenium-based E2E (or manual for now, since Playwright's Firefox extension support is limited).

## 12. Chrome Web Store and AMO submission

- [ ] Create store listing assets:
  - 1280×800 screenshot of the extension in action.
  - Small promo tile (440×280).
  - Description text.
  - Privacy policy URL (GitHub Pages or markdown in repo).
- [ ] Submit to **Firefox Add-ons (AMO)**:
  - Source code submission: AMO requires source for review if the code is minified. WXT builds are not minified by default, but if we add minification, submit source.
  - Wait for review (can take days to weeks for first submission).
  - Address review feedback.
- [ ] Submit to **Chrome Web Store**:
  - $5 one-time registration fee.
  - Similar screenshots and description.
  - Review typically faster than AMO.
- [ ] Publish tags and releases on GitHub: attach `.zip` builds to each GitHub release.

---

*No milestone file for M6 is tracked in the implementation board. This document serves as a reference for the direction of post-MVP work.*