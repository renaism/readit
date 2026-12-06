# ReadIt

Cross-browser extension that turns a reddit thread into a single, cohesive article with a
user-configured LLM.

## Requirements

- Node.js 20+
- [pnpm](https://pnpm.io) 10 (`corepack enable` or install globally)
- Firefox or Chrome based browser

## Reddit login required

> **Note:** You need to be logged in to Reddit in the same browser profile for ReadIt to work
> reliably. Reddit blocks or captchas logged-out requests to thread `.json` endpoints, so
> logged-out sessions may fail with a 403 or captcha page. Log in to `reddit.com` before using
> the extension.

## Development

```sh
pnpm install
pnpm dev              # Firefox (primary target)
pnpm dev chrome       # Chrome
pnpm dev:firefox      # explicit Firefox script
pnpm dev:chrome       # explicit Chrome script
```

WXT starts the dev server, loads the extension, and opens the browser. In development the
overlay opens on any Reddit page so the scaffold can be verified; in production builds it only
opens on pages a registered adapter supports.

WXT opens Chrome through `web-ext`, which only auto-detects a packaged Chrome/Chromium. If you
have no system Chrome/Chromium (only a Chromium fork, or a downloaded Chrome for Testing), set
`READIT_CHROME_PATH` to the executable:

```sh
READIT_CHROME_PATH=/usr/bin/chromium pnpm dev:chrome
```

Without an override, `pnpm dev:chrome` probes `PATH` for Chrome/Chromium first, then common
install locations, Chrome for Testing caches, and finally Chromium forks (Brave, Edge, Vivaldi,
Opera, Thorium). `CHROME_PATH`, if already exported, always wins.

### Build and package

```sh
pnpm build            # Firefox + Chrome
pnpm build:firefox
pnpm build:chrome
pnpm zip              # distributable zips for both browsers
```

Build output goes to `dist/firefox-mv3/` and `dist/chrome-mv3/`.

### Checks

```sh
pnpm lint             # Biome lint
pnpm fmt              # Biome format + safe fixes
pnpm typecheck        # tsc --noEmit
pnpm test             # Vitest
```

Run all three checks (`lint`, `typecheck`, `test`) before committing.

## Manual install

- **Firefox:** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**,
  and select `dist/firefox-mv3/manifest.json`.
- **Chrome:** open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and
  select `dist/chrome-mv3/`.

In a dev build, click the ReadIt toolbar icon on a Reddit thread page (or press `Ctrl+Shift+R` /
`Cmd+Shift+R`) to open the scaffold overlay. Non-thread Reddit pages and production builds show
a brief toast instead until an adapter is registered (M1), because no site adapters ship in M0.

## Architecture

```
src/
  entrypoints/
    background.ts      # action/command listener → content-script message
    content.tsx        # detection, Shadow DOM overlay, SPA URL handling
    options/           # settings page scaffold
  adapters/
    types.ts           # SiteAdapter, NormalizedThread, PostNode, FetchContext
    registry.ts        # adapter registration + detection
  lib/
    messaging.ts       # background → content message contracts
  ui/
    Overlay.tsx        # minimal overlay panel
    toast.ts           # unsupported-page notification
tests/                 # Vitest unit tests
docs/                  # project plan and milestone checklists
```

The content script fetches site data (same-origin); the background owns LLM access and secrets.
Only `NormalizedThread` crosses the adapter boundary. M0 registers no concrete adapters yet.

## Security and privacy

- API keys will live in `browser.storage.local`, never `storage.sync`, and will only be read by
  the background page.
- The API key must never be exposed to content scripts or page context.
- Only normalized thread text will be sent to the configured provider; no cookies, page HTML, or
  browsing history.
- The extension declares no telemetry and does not persistently store thread content or generated
  articles by default.
- LLM output will be sanitized before rendering.

## License

MIT. See [LICENSE](LICENSE).
