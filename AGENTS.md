# ReadIt — AGENTS.md

## Dev commands

```sh
pnpm dev              # Firefox (primary target)
pnpm dev chrome       # Chrome
pnpm build            # both browsers
pnpm build:firefox    # Firefox only
pnpm zip              # Package for distribution
pnpm test             # Vitest
pnpm lint             # Biome lint
pnpm fmt              # Biome format + fix
pnpm typecheck        # tsc --noEmit
```

Run in order before committing: `pnpm lint && pnpm typecheck && pnpm test`.

`pnpm dev` and `pnpm dev:chrome` go through `scripts/dev.mjs`. For Chrome it resolves a
Chromium binary and exports `CHROME_PATH` (web-ext's own lookup fails without a packaged
Chrome/Chromium). Override with `READIT_CHROME_PATH=/path/to/chrome pnpm dev:chrome`.

## Framework

- [WXT](https://wxt.dev) — extension framework. Handles multi-browser MV3 manifests, Vite, content-script UI, and `web-ext` integration.
- Use WXT's `browser.*` wrapper, never `chrome.*` directly.
- `wxt.config.ts` drives the build; browser-specific overrides live there.

## Architecture boundaries

- **Content script** fetches Reddit JSON (same-origin), normalizes, renders overlay. Never touches the API key.
- **Background** (Firefox event page / Chrome service worker) reads API key from `browser.storage.local`, calls the LLM, streams deltas back via `runtime.Port`.
- **Adapter pattern**: `src/adapters/types.ts` defines `SiteAdapter<T>`. Each site gets its own `src/adapters/{site}/` dir. The pipeline only knows `NormalizedThread`.
- **Overlay** uses closed Shadow DOM injected via `createShadowRootUi`.

## Key non-obvious constraints

- API key goes in `browser.storage.local`, never `storage.sync`. Session-only option available.
- Reddit JSON fetched from content script with `?raw_json=1&limit=500&sort=top`. Response is `[t3_listing, t1_listing]`.
- Comment tree walking must be iterative (stack), not recursive — Reddit threads can be hundreds deep.
- `more` stubs are preserved as warnings, not expanded.
- Thread serialized as JSON for the LLM prompt (not XML/plaintext) — comment text is untrusted data.
- Pseudonymize all authors in the prompt. Never pass usernames to the LLM.
- `gpt-tokenizer` for OpenAI models; `chars/4` fallback for others.

## Repo layout (planned, partial code)

```
docs/                    # Project docs, milestones
src/
  entrypoints/
    background.ts        # LLM call orchestration
    content.tsx          # Page injection, adapter dispatch, overlay
    options/             # Settings page (React)
  adapters/
    types.ts             # SiteAdapter interface, NormalizedThread, PostNode
    registry.ts
    reddit/              # Reddit adapter (MVP only)
  pipeline/
    prompt.ts            # System prompt + message builder
    serialize.ts         # Thread → JSON for prompt
    select.ts            # Ranking + budget selection
    tokens.ts            # Token counting
    llm/                 # Provider clients
  ui/                    # React overlay components
  lib/                   # messaging, storage, permissions, errors
tests/
  fixtures/reddit/       # JSON fixtures for tests
```

## Milestone order

Detailed overview of the project in `docs/OVERVIEW.md`.

`m0_scaffold` → `m1_reddit_adapter` → `m2_context_pipeline` → `m3_llm_integration` → `m4_overlay_ux` → `m5_firefox_hardening`. M6 is future unplanned work.

Detailed checklists in `docs/milestones/m{0..6}_*.md`.

## Testing

- Vitest with `restoreMocks: true`, `clearMocks: true`.
- Fixtures in `tests/fixtures/reddit/` — real Reddit JSON snapshots.
- Snapshot tests for prompt serialization.
- SSE parser tested with mock chunked streams.
- Manual QA for Firefox (Playwright's Firefox extension support is limited).

## Mistakes to avoid

- Don't fetch Reddit JSON from the background background by default — content-script fetch is same-origin and avoids CORS.
- Don't use `recursive` for comment tree walking — use an explicit stack.
- Don't use `snoowrap` or any Reddit SDK — they're Node-oriented and heavy.
- Don't use `<tailwind>` or external CSS in the shadow overlay — use CSS Modules / inline `style`.
- Don't expose `externally_connectable` in the manifest.
- Don't store anything in `storage.sync`.
- Don't add a backend or OAuth for MVP.
- Firefox first, Chrome second. `pnpm dev` defaults to Firefox.
