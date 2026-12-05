#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const wxtBin = join(dirname(require.resolve('wxt')), '..', 'bin', 'wxt.mjs');

const args = process.argv.slice(2);
const browsers = new Set(['firefox', 'chrome', 'edge']);
const requestedBrowser = args.find((arg) => browsers.has(arg));
const browser = requestedBrowser ?? 'firefox';
const passthrough = args.filter((arg) => !browsers.has(arg));

// `pnpm dev` defaults to Firefox (the primary target). `pnpm dev chrome`
// switches to Chrome without needing a separate script.
const child = spawn(process.execPath, [wxtBin, '-b', browser, ...passthrough], {
  stdio: 'inherit',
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
