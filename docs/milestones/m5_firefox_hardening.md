# M5 — Firefox-First Hardening

> Polish, test, and package the extension for Firefox as the primary target, while keeping Chrome build-compatible. Run the full QA matrix, fix browser-specific quirks, write docs, and prepare for distribution.

## 1. `web-ext lint` and compliance

- [ ] Run `web-ext lint` on the Firefox build artifact:
  - [ ] Fix all errors and warnings.
  - [ ] Address advisories where practical (document remaining ones in a note).
  - [ ] Ensure `browser_specific_settings.gecko.id` is set and valid.
  - [ ] Ensure `strict_min_version` is set to a Firefox version that supports MV3 (e.g. `"121.0"` or later).
  - [ ] Ensure all permissions are explained in the `manifest.json` `permissions` field descriptions (MV3 requirement).
- [ ] Data-collection disclosure: if any optional telemetry or error reporting is added, declare it in the Firefox add-on listing. (MVP has none — affirm that explicitly in the manifest.)
- [ ] AMO review checklist:
  - [ ] No remote code execution (only WXT-bundled scripts, no eval, no dynamic imports from URLs).
  - [ ] All network requests are declared in host_permissions.
  - [ ] API key is stored in `storage.local` only, not sent to any third party except the configured provider.
  - [ ] Privacy policy page or section in README (even if MVP has no data collection).

## 2. Permission handling audit

- [ ] Verify MV3 host permissions on Firefox:
  - [ ] `activeTab` permission is sufficient for the content script to inject the overlay without explicit `scripting` permission (test both with and without).
  - [ ] If `scripting.executeScript` fallback is needed, implement it in `background.ts`:
    - `browser.tabs.executeScript(tabId, { file: "/content/content.js" })` as a fallback when the content script fails to load.
  - [ ] Provider origins: test that `optional_host_permissions` work on Firefox for adding custom LLM provider URLs.
  - [ ] `clipboardWrite` permission: if using `navigator.clipboard.writeText()`, declare it and verify on Firefox.
  - [ ] `storage.local` permissions: verify the permission warning dialog appears only once on first use.
- [ ] Document in README: "Firefox will show a permission dialog on first run — this is for storing your API key and settings locally."

## 3. Firefox-specific rendering QA

- [ ] Test overlay on these Firefox configurations:
  - [ ] **Firefox Developer Edition** (latest).
  - [ ] **Firefox Nightly** (upcoming changes).
  - [ ] **Firefox ESR** if practical (optional, for enterprise users).
  - [ ] **Logged-out Reddit** (no session cookies).
  - [ ] **Logged-in Reddit** (old and new UI).
  - [ ] **High-DPI / 4K display** — scaling issues.
  - [ ] **200% zoom** — overlay should still be usable.
  - [ ] **Reduced motion: "Reduce motion"** Firefox a11y setting — verify no critical transitions break.
  - [ ] **Dark mode** Firefox theme + page dark mode — contrast check.
- [ ] Specific Firefox CSS quirks:
  - [ ] Scrollbar width: overlay panel uses `scrollbar-gutter: stable` if possible.
  - [ ] `dialog` element: if using `<dialog>`, test on Firefox — it has different default styling from Chrome.
  - [ ] `::backdrop` pseudo-element support (not well supported on Firefox — avoid, use a real `<div>` for scrim).
  - [ ] Shadow DOM: verify `closed` mode is properly isolated on Firefox.
  - [ ] Check that `z-index: 2147483640` works within Firefox's stacking context (it should).

## 4. Chrome build compatibility

- [ ] Build with `wxt build --browser chrome` and verify:
  - [ ] `dist/chrome-mv3/` is generated without errors.
  - [ ] Load unpacked extension in Chrome:
    - [ ] Overlay appears and works.
    - [ ] Settings page renders.
    - [ ] Test connection button works.
    - [ ] Background service worker registers (check in `chrome://extensions`).
  - [ ] Check for `chrome.*` API usage that differs from `browser.*`:
    - [ ] WXT's `browser` wrapper should abstract these; test that every call path works on Chrome.
    - [ ] Chrome service worker lifecycle: test that streaming generation doesn't drop during a long generation (if it does, add keepalive messages every 15 seconds).
  - [ ] Chrome manifest specificities:
    - [ ] No `browser_specific_settings.gecko` in Chrome manifest (WXT handles this).
    - [ ] `host_permissions` format matches Chrome expectations.
- [ ] Known Chrome differences to document:
  - [ ] Chrome's service worker may go to sleep after 30s of inactivity — streaming messages keep it alive, but test this.
  - [ ] Chrome's permission model for custom provider origins.
  - [ ] `clipboardWrite` permission behavior on Chrome.

## 5. Package builds

- [ ] `pnpm build:firefox` → `wxt build --browser firefox` → produces `dist/firefox-mv3/`:
  - [ ] Validate that the `.zip` file is valid and can be loaded as a temporary add-on in Firefox.
  - [ ] `pnpm zip:firefox` → `wxt zip --browser firefox` → produces a `.zip` suitable for AMO submission.
- [ ] `pnpm build:chrome` → `wxt build --browser chrome` → produces `dist/chrome-mv3/`:
  - [ ] `pnpm zip:chrome` → produces a `.zip` for Chrome Web Store submission.
- [ ] Verify that the extension icons are included and properly referenced in the manifest.
- [ ] Verify that no development-only files (test fixtures, source maps, config files) leak into the built package.
- [ ] Verify that the package size is reasonable (< 2MB compressed for MVP).

## 6. README and documentation

- [ ] `README.md` — required sections:
  - [ ] **What it is**: one-paragraph description with screenshot (placeholder for now).
  - [ ] **Installation**:
    - Firefox: "Install from [Firefox Add-ons](link) or load as temporary add-on."
    - Chrome: "Install from [Chrome Web Store](link) or load unpacked."
  - [ ] **Quick start**:
    1. Install the extension.
    2. Click the ReadIt icon in the toolbar.
    3. Configure an LLM provider in the settings page.
    4. Navigate to a Reddit post and click the icon.
  - [ ] **Privacy disclosure**:
    - "ReadIt sends thread content to the LLM provider you configure. Your API key is stored locally and never sent to anyone except your configured provider. No telemetry, no data collection, no external servers."
  - [ ] **Supported sites**: Reddit (more coming).
  - [ ] **Building from source**: commands for dev, build, zip.
  - [ ] **Architecture**: short description + link to `docs/OVERVIEW.md`.
  - [ ] **Contributing**: how to add a new adapter, PR guidelines.
  - [ ] **License**: MIT.
- [ ] Add a `LICENSE` file (MIT).
- [ ] Add a `CONTRIBUTING.md` with:
  - Code style (Biome).
  - Test expectations.
  - Adapter contribution guide.
  - PR checklist.

## 7. Manual QA checklist

- [ ] **Smoke tests (run after every M5 change)**:
  - [ ] Open extension on a Reddit post → overlay opens.
  - [ ] Generate an article → text streams in.
  - [ ] Copy button → clipboard contains Markdown.
  - [ ] Regenerate → new article generated.
  - [ ] Close overlay → scroll restored.
  - [ ] Open on unsupported page → "Unsupported page" toast.
  - [ ] Open without API key → setup card.
  - [ ] Settings page → change provider, save, re-open overlay → new provider used.
- [ ] **Edge case tests**:
  - [ ] Very long thread (>500 comments) → pipeline handles, warning shown.
  - [ ] Thread with deleted/removed comments → no rendering issues.
  - [ ] Thread with only `[deleted]` comments → graceful message.
  - [ ] Thread with empty selftext → no crash.
  - [ ] Private/removed subreddit → clear error message.
  - [ ] Reddit share link (`/r/sub/s/token`) → resolves and loads.
  - [ ] Non-Reddit URL when action is clicked → "Unsupported page".
  - [ ] Internet disconnected during generation → clear error, retry button.
  - [ ] API key invalid → "The API key was rejected."
  - [ ] Content too long for model → actionable error.
  - [ ] Firefox add-on disabled/re-enabled → settings persist.
  - [ ] Multiple tabs with overlay open simultaneously → each is independent.

## 8. Performance and size optimization

- [ ] Run `pnpm build` with and inspect output size. Identify if anything is unexpectedly large.
- [ ] If bundle is large (> 2MB), investigate:
  - [ ] Are `react-markdown`, `remark-gfm`, `rehype-sanitize` pulling in transitive deps that could be stripped?
  - [ ] Are test fixtures being included? (Exclude them in build.)
  - [ ] Is the `gpt-tokenizer` model data bloating the build? Consider lazy-loading or smaller tokenizer.
- [ ] Ensure all async operations have timeouts (fetch, LLM stream, test connection).
- [ ] Profile memory: does the content script release the thread data after the overlay closes?
  - [ ] Set reference to `null` on close, clear in-memory cache on unload.

## 9. Error reporting and logging (debug mode)

- [ ] Add a debug mode toggle in settings (hidden behind "Advanced"):
  - [ ] When enabled: log structured operation data to `console.log` in the background.
  - [ ] Format: `[ReadIt] [<component>] <message> <data?>`.
  - [ ] Never log API keys or tokens.
  - [ ] Log: adapter detection, normalized comment count, selection stats, token counts, LLM response time, error codes.
  - [ ] When disabled: no console output (keep production clean).
- [ ] Add `displayError` helper that shows a user-friendly error in the overlay with a collapsible "Details" section containing the error code and a brief technical message (for support).

## 10. Final pre-release checklist

- [ ] All tests pass: `pnpm lint && pnpm typecheck && pnpm test`.
- [ ] Firefox temporary add-on loads without warnings.
- [ ] Chrome unpacked extension loads without warnings.
- [ ] README is complete.
- [ ] `docs/OVERVIEW.md` is up-to-date.
- [ ] All milestone files in `docs/milestones/` are reviewed and reflect current code state.
- [ ] `.gitignore` covers `dist/`, `.wxt/`, `node_modules/`, `*.local.*`.
- [ ] Version number in `package.json` is set to `0.1.0`.
- [ ] Git tag `v0.1.0` is created.

## Deliverables

- Firefox MV3 extension passing `web-ext lint`.
- Chrome MV3 extension building without errors.
- QA checklist completed for Firefox with documented results.
- README, LICENSE, CONTRIBUTING.md.
- Package builds ready for side-loading.
- Debug mode for future troubleshooting.