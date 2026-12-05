import { defineConfig } from 'wxt';

const extensionName = 'ReadIt';
const extensionDescription =
  'Synthesize a forum thread into a single, readable article with your own LLM.';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  srcDir: 'src',
  outDir: 'dist',
  manifestVersion: 3,
  manifest: ({ browser }) => ({
    name: extensionName,
    description: extensionDescription,
    // `externally_connectable` is intentionally omitted: no external origin can
    // message the extension by default, and the project intentionally keeps it out.
    permissions: ['storage', 'clipboardWrite'],
    host_permissions: [
      'https://*.reddit.com/*',
      'https://*.openai.com/*',
      'https://*.openrouter.ai/*',
      'http://localhost/*',
      'http://127.0.0.1/*',
    ],
    // Custom provider endpoints are granted on demand from the options page.
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    action: {
      default_title: 'ReadIt — synthesize this thread',
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
        128: 'icon/128.png',
      },
    },
    commands: {
      'open-overlay': {
        suggested_key: {
          default: 'Ctrl+Shift+R',
          mac: 'Command+Shift+R',
        },
        description: 'Open ReadIt on the current thread',
      },
    },
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'readit@renaism',
              strict_min_version: '142.0',
              data_collection_permissions: {
                // Thread text is sent to the user's configured LLM provider
                // once generation ships; users must consent before install.
                required: ['websiteContent'],
              },
            },
          },
        }
      : {}),
  }),
});
