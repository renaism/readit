# M4 — Overlay UX

> Build the full reading-panel overlay. Wire it to the background generation pipeline, stream Markdown rendering into the panel, and handle all interaction states. This is where the extension becomes usable end-to-end.

## 1. Shadow DOM overlay component

- [x] `src/ui/Overlay.tsx`:
  - [x] Use WXT's `createShadowRootUi` to inject the overlay into the page.
  - [x] If `createShadowRootUi` is unavailable or fails, fall back to a manual approach:
    - Create `<div id="readit-root">` inside `document.documentElement`.
    - Attach `attachShadow({ mode: "closed" })`.
    - Append a `<style>` reset and the component HTML.
  - [x] Overlay structure (closed shadow DOM):
    ```
    <div id="readit-backdrop">               <!-- fixed, inset:0, z-index:2147483640 -->
      <div id="readit-scrim" />              <!-- semi-transparent bg -->
      <div id="readit-panel" role="dialog" aria-modal="true" aria-label="ReadIt article">
        <header id="readit-header">
          <span id="readit-source" />        <!-- "r/programming" link -->
          <span id="readit-model-badge" />   <!-- "via gpt-4o" -->
          <div id="readit-actions">           <!-- settings, copy, close -->
            <button id="readit-settings" />
            <button id="readit-copy" />
            <button id="readit-close" aria-label="Close" />
          </div>
        </header>
        <main id="readit-content">            <!-- scrollable article body -->
          <div id="readit-state" />            <!-- progress or error -->
          <div id="readit-article" />          <!-- rendered Markdown -->
        </main>
        <footer id="readit-footer">
          <button id="readit-regenerate" />
          <button id="readit-open-source" />
          <span id="readit-usage" />          <!-- token count / cost -->
        </footer>
      </div>
    </div>
    ```
  - [x] Styling (inline in shadow DOM `<style>`):
    - Reset: `margin: 0`, `padding: 0`, `box-sizing: border-box`, `font: inherit`.
    - Backdrop: full viewport, `position: fixed`, `inset: 0`, `z-index: 2147483640`.
    - Scrim: semi-transparent black (`rgba(0,0,0,0.6)`), `pointer-events: none`.
    - Panel: centered, `max-width: 820px`, `max-height: 90vh`, `overflow-y: auto`.
    - Article text: `max-width: 68ch`, `line-height: 1.7`.
    - Responsive: on screens < 640px, full-width sheet with `inset: 0`.
    - Theme: `prefers-color-scheme: dark` → dark background and inverted text. Plus manual toggle button.
    - Smooth transitions: `transition: opacity 0.2s, transform 0.2s` (only where motion is acceptable).
    - **All** styles inside shadow DOM to avoid page-style interference.

## 2. State machine

- [x] `src/ui/OverlayState.ts`:
  ```ts
  type OverlayState =
    | { state: "idle" }
    | { state: "fetching" }
    | { state: "selecting" }
    | { state: "generating"; accumulated: string }
    | { state: "done"; markdown: string; usage?: UsageInfo }
    | { state: "error"; code: string; message: string };
  ```
- [x] The overlay component renders different sections based on current state.
- [x] Transitions managed by a small reducer inside the component (no external state machine library).

## 3. Progress display during generation

- [x] `"fetching"` state:
  - Show a spinner + "Fetching thread from Reddit…"
  - Show the subreddit and title if available (from normalized thread).
- [x] `"selecting"` state:
  - Show "Reading N comments…" with a progress bar (indeterminate or percentage after M2 stats).
- [x] `"generating"` state:
  - Show "Writing article…" and the expanding article text below.
  - Render text as plain text while streaming (to avoid flickering Markdown re-render).
  - Every ~500ms or every 10 deltas, batch the accumulated text and re-render it through `react-markdown` in a throttled manner.
  - Show a blinking cursor at end of stream (`<span class="cursor">|</span>`).
- [x] `"done"` state:
  - Remove cursor.
  - Show final formatted Markdown.
  - Show token usage / cost estimate (if `usage` is returned).
- [x] `"error"` state:
  - Show error icon + readable error message + action button ("Retry" or "Check settings").
  - Map error codes to user-friendly messages:
    - `NO_API_KEY` → "Configure an API key in settings to start." + Settings button.
    - `CONSENT_REQUIRED` → "Please confirm that you've read the privacy note in settings."
    - `AUTH_ERROR` → "The API key was rejected by the provider."
    - `RATE_LIMITED` → "Rate limited. Waiting and retrying…" (auto-retry).
    - `CONTEXT_TOO_LONG` → "The thread is too long for the selected model. Try a model with a larger context window or reduce max input tokens."
    - `PROVIDER_ERROR` → "The LLM provider returned an error. Check your settings and try again."
    - `NETWORK_ERROR` → "Could not reach the provider. Check your internet connection."

## 4. Streaming Markdown rendering

- [x] `src/ui/Article.tsx`:
  - [x] Accept raw Markdown string and a `streaming: boolean` flag.
  - [x] Use `react-markdown` with `remark-gfm` plugin for GitHub-flavored Markdown (tables, strikethrough, autolinks, task lists).
  - [x] Use `rehype-sanitize` to strip dangerous HTML:
    - Allow only `h1`–`h6`, `p`, `ul`, `ol`, `li`, `a`, `code`, `pre`, `blockquote`, `hr`, `em`, `strong`, `del`, `table`, `thead`, `tbody`, `tr`, `th`, `td`, `img` (but strip `src` unless whitelisted).
    - For all links: `target="_blank" rel="noopener noreferrer"`.
    - Strip `style`, `class`, `id`, `on*` event attributes.
    - Strip `<script>`, `<iframe>`, `<object>`, `<embed>` entirely.
    - Strip inline CSS (`style` attributes).
  - [x] Throttle: when `streaming === true`, only re-render every 8 incoming deltas or every 200ms, whichever is later, to avoid thrashing.
  - [x] When `streaming === false` (done or non-streamed), render once with full processing.
  - [x] Handle edge case: Markdown with only whitespace → render as empty article placeholder.
  - [x] Handle oversized code blocks: `max-height: 400px; overflow: auto`.

## 5. Interaction and keyboard shortcuts

- [x] Open overlay:
  - Action click → `overlay.open()`.
  - Keyboard shortcut (`Ctrl+Shift+R` / `Cmd+Shift+R`) registered in manifest `commands`.
- [x] Close overlay:
  - `Escape` key.
  - Click outside the panel (on the scrim).
  - Click close button `×`.
  - On close: restore page scroll position (save `document.documentElement.style.overflow` before override), return focus to the element that had it before the overlay opened.
- [x] Inside overlay (focus trap):
  - `Tab` and `Shift+Tab` cycle through: Close → Settings → Copy → Panel content (as one navigable block) → Regenerate → Open source → Close.
  - First tab into the overlay focuses the Close button.
  - Last tab wraps back to Close.
  - `Escape` closes regardless of focus position.
- [x] Copy button:
  - Copies `accumulated` (if generating) or final Markdown to clipboard.
  - Shows brief "Copied!" tooltip for 2 seconds.
- [x] Regenerate button:
  - Calls `cancel` on current request, then triggers a new `generate` with the same settings.
  - Confirmation if currently generating ("Stop generation and start over?").

## 6. First-run consent and setup state

- [x] When the overlay opens and `settings.consentGiven !== true`:
  - Show a compact setup card inside the panel instead of the generation flow.
  - Title: "Welcome to ReadIt"
  - Body: "I'll turn this thread into an article using an AI model. Thread content will be sent to the LLM provider you configure. Configure a provider and API key in Settings, then consent to continue."
  - Two buttons: "Open Settings" and "Dismiss".
  - "Open Settings" opens the options page in a new tab.
  - "Dismiss" closes the overlay.
- [x] When the overlay opens and `settings.consentGiven === true` but no API key is configured:
  - Similar card: "No API key configured. Open settings to add one."
  - "Open Settings" button.
- [x] After save in settings → the overlay (if open at the same time) is not affected. User closes and re-opens.

## 7. Copy and export actions

- [x] Copy:
  - `document.execCommand("copy")` with a textarea containing the raw Markdown.
  - Or use `navigator.clipboard.writeText()` (requires `clipboardWrite` permission in manifest or user gesture).
  - Fallback to `execCommand` if clipboard API fails.
- [x] "Open source" button:
  - Opens `thread.source.url` in a new tab.
- [x] Usage display:
  - After generation: "~1,200 tokens · $0.006" or similar estimate.
  - Token prices pulled from a small lookup table per model (approximate). Unknown models show token count only.

## 8. Scroll lock and restore

- [x] On overlay open:
  - Save `document.body.style.overflow` and `document.documentElement.style.overflow`.
  - Set both to `hidden`.
  - Save scroll position: `window.scrollY`, `window.scrollX`.
- [x] On overlay close:
  - Restore saved `overflow` values.
  - `window.scrollTo(savedX, savedY)`.

## 9. SPA navigation handling

- [x] If the page navigates to a different Reddit post while the overlay is open:
  - Close the overlay automatically.
  - Cancel any in-flight generation.
- [x] If the overlay is open and the user manually navigates away (URL changes):
  - Same auto-close + cancel.
- [x] Listen to `wxt:locationchange` event and any `popstate` / `pushState` interception.

## 10. Dark mode toggle

- [x] Inside the overlay, a sun/moon icon that toggles between light and dark themes.
- [x] Default theme follows `prefers-color-scheme` media query.
- [x] Toggle preference stored in `browser.storage.local` (`readit.theme: "light" | "dark" | "auto"`).

## 11. Integration test (manual checklist)

- [ ] Open overlay on a supported Reddit thread.
- [ ] Overlay renders centered with correct styling.
- [ ] Close via Escape, scrim click, Close button.
- [ ] Focus trap: Tab cycles correctly.
- [ ] Copy button copies raw Markdown to clipboard.
- [ ] Regenerate button stops current generation and starts new one.
- [ ] Scroll lock: page doesn't scroll while overlay is open.
- [ ] Scroll restore: original scroll position restored on close.
- [ ] SPA navigation: navigating to another post closes overlay.
- [ ] Error state: disconnect network → "Network error" shown.
- [ ] Setup card: no API key → setup card shown instead of generation.
- [ ] Dark mode toggle works and persists.
- [ ] Responsive layout: narrow browser window → full-width sheet.

## Deliverables

- Complete Shadow DOM overlay with all states, progress, error handling.
- Streaming Markdown rendering with throttling.
- Focus trap, scroll lock, keyboard shortcuts.
- First-run consent flow and setup card.
- Copy, regenerate, open-source actions.
- Dark mode toggle.

## Dependencies to install

| Package | Purpose |
|---|---|
| `react-markdown` | Render Markdown to HTML |
| `remark-gfm` | GitHub-Flavored Markdown support |
| `rehype-sanitize` | Sanitize rendered HTML |