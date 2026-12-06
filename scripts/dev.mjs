#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { accessSync, constants, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const wxtBin = join(dirname(require.resolve('wxt')), '..', 'bin', 'wxt.mjs');

const args = process.argv.slice(2);
const browsers = new Set(['firefox', 'chrome', 'edge']);
const requestedBrowser = args.find((arg) => browsers.has(arg));
const browser = requestedBrowser ?? 'firefox';
const passthrough = args.filter((arg) => !browsers.has(arg));

// `pnpm dev` defaults to Firefox (the primary target). `pnpm dev chrome`
// switches to Chrome without needing a separate script.

// web-ext locates Chrome via `chrome-launcher`, which on Linux only probes the
// CHROME_PATH env var, `.desktop` entries, and a short list of `which` names.
// Machines without a packaged Chrome/Chromium (e.g. only a Chromium fork) fail
// there, so resolve a binary ourselves and pass it on as CHROME_PATH.
const CHROMIUM_NAMES = [
  // Real Chrome/Chromium first: installing one should take precedence over forks.
  'google-chrome-stable',
  'google-chrome',
  'chromium',
  'chromium-browser',
  'ungoogled-chromium',
];

const CHROMIUM_PATHS = [
  '/opt/google/chrome/chrome',
  '/opt/chromium/chrome',
  '/usr/lib/chromium/chromium',
];

const CHROMIUM_FORK_NAMES = [
  'brave-browser',
  'brave',
  'microsoft-edge-stable',
  'microsoft-edge',
  'vivaldi-stable',
  'opera',
  'thorium',
  'thorium-browser',
];

const CHROMIUM_FORK_PATHS = ['/opt/thorium-browser-avx2/thorium'];

/** Minimum Chrome version web-ext can load an MV3 extension into via CDP. */
const MINIMUM_CHROMIUM_MAJOR = 116;

function isExecutable(file) {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findOnPath(name) {
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = join(dir, name);
    if (isExecutable(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

/** Children of `dir`, newest-looking first (version directories sort by name). */
function entriesNewestFirst(dir) {
  try {
    return readdirSync(dir)
      .filter((name) => !name.startsWith('.'))
      .sort()
      .reverse()
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

/** Locally downloaded Chrome for Testing / Playwright Chromium builds. */
function chromeForTestingCandidates() {
  const home = homedir();
  const layouts = ['chrome-linux64/chrome', 'chrome-linux/chrome'];
  const downloaded = entriesNewestFirst(join(home, '.local/share/chrome-for-testing')).flatMap(
    (dir) => layouts.map((layout) => join(dir, layout)),
  );
  const playwright = entriesNewestFirst(join(home, '.cache/ms-playwright'))
    .filter((dir) => basename(dir).startsWith('chromium-'))
    .flatMap((dir) => layouts.map((layout) => join(dir, layout)));
  return [...downloaded, ...playwright];
}

function chromiumCandidates() {
  const candidates = [
    ...CHROMIUM_NAMES.map(findOnPath),
    ...CHROMIUM_PATHS,
    ...chromeForTestingCandidates(),
    ...CHROMIUM_FORK_NAMES.map(findOnPath),
    ...CHROMIUM_FORK_PATHS,
  ];
  return [...new Set(candidates.filter((candidate) => candidate && isExecutable(candidate)))];
}

function resolveChromium() {
  const override = process.env.READIT_CHROME_PATH;
  if (override) {
    if (!isExecutable(override)) {
      console.error(`[ReadIt] READIT_CHROME_PATH is not an executable file: ${override}`);
      process.exit(1);
    }
    return override;
  }
  if (process.env.CHROME_PATH) {
    return process.env.CHROME_PATH;
  }
  const [found] = chromiumCandidates();
  return found;
}

function majorVersion(binary) {
  try {
    const output = execFileSync(binary, ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5_000,
    });
    const match = output.match(/(\d+)\./);
    return match ? Number(match[1]) : undefined;
  } catch {
    return undefined;
  }
}

function printChromiumHint() {
  console.error(`[ReadIt] No Chrome/Chromium executable found to open for "${browser}".
  Install one:      sudo pacman -S chromium
  Or point at one:  READIT_CHROME_PATH=/path/to/chrome pnpm dev:chrome`);
}

const env = { ...process.env };

if (browser === 'chrome') {
  const chromium = resolveChromium();
  if (!chromium) {
    printChromiumHint();
    process.exit(1);
  }
  env.CHROME_PATH = chromium;
  console.log(`[ReadIt] Using Chromium: ${chromium}`);

  const major = majorVersion(chromium);
  if (major && major < MINIMUM_CHROMIUM_MAJOR) {
    console.warn(
      `[ReadIt] ${chromium} reports Chrome ${major}; web-ext needs Chrome ${MINIMUM_CHROMIUM_MAJOR}+ to load the extension.`,
    );
  }
}

const child = spawn(process.execPath, [wxtBin, '-b', browser, ...passthrough], {
  stdio: 'inherit',
  env,
});

let stopping = false;

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (stopping) {
      return;
    }
    stopping = true;
    child.kill(signal);
  });
}

child.on('error', (error) => {
  console.error('[ReadIt] Failed to start WXT:', error);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  process.exit(signal === 'SIGINT' ? 130 : (code ?? 1));
});
