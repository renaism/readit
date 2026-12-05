import { createRoot, type Root } from 'react-dom/client';
import { browser } from 'wxt/browser';
import {
  createShadowRootUi,
  type ShadowRootContentScriptUi,
} from 'wxt/utils/content-script-ui/shadow-root';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { detectAdapter } from '@/adapters/registry';
import { isOpenOverlayMessage } from '@/lib/messaging';
import { Overlay } from '@/ui/Overlay';
import { showToast } from '@/ui/toast';

type OverlayUi = ShadowRootContentScriptUi<Root>;

export default defineContentScript({
  matches: ['*://reddit.com/*', '*://*.reddit.com/*'],
  runAt: 'document_idle',
  cssInjectionMode: 'ui',

  async main(ctx) {
    let ui: OverlayUi | null = null;
    let opening = false;

    const closeOverlay = () => {
      ui?.remove();
      ui = null;
    };

    const openOverlay = async (status?: string) => {
      if (ui || opening || ctx.isInvalid) {
        return;
      }

      opening = true;
      try {
        const created = await createShadowRootUi(ctx, {
          name: 'readit-overlay',
          position: 'overlay',
          anchor: 'body',
          append: 'last',
          zIndex: 2147483647,
          mode: 'closed',
          onMount: (container) => {
            const root = createRoot(container);
            root.render(<Overlay onClose={closeOverlay} status={status} />);
            return root;
          },
          onRemove: (root) => {
            root?.unmount();
          },
        });

        created.mount();
        ui = created;
      } catch (error) {
        console.error('[ReadIt] Failed to open overlay', error);
        showToast('ReadIt: failed to open overlay');
      } finally {
        opening = false;
      }
    };

    const toggleOverlay = async (status?: string) => {
      if (ui) {
        closeOverlay();
        return;
      }
      await openOverlay(status);
    };

    const handleAction = async () => {
      const adapter = detectAdapter(new URL(location.href));

      if (!adapter) {
        console.info('[ReadIt] No adapter registered for this page:', location.href);
        showToast('ReadIt: unsupported page');

        // During development there are no adapters yet, so open the scaffold
        // overlay to make it possible to verify injection and closing.
        if (!import.meta.env.DEV) {
          return;
        }
      } else {
        console.info(`[ReadIt] Adapter detected: ${adapter.id}`);
      }

      await toggleOverlay(adapter ? `Adapter: ${adapter.id}` : 'Scaffold overlay (no adapter)');
    };

    const handleMessage = (message: unknown) => {
      if (isOpenOverlayMessage(message)) {
        void handleAction();
      }
    };

    browser.runtime.onMessage.addListener(handleMessage);
    ctx.onInvalidated(() => {
      browser.runtime.onMessage.removeListener(handleMessage);
      closeOverlay();
    });

    // Reddit is a SPA; re-evaluate when the URL changes.
    ctx.addEventListener(window, 'wxt:locationchange', (event) => {
      const adapter = detectAdapter(event.newUrl);
      console.debug(
        `[ReadIt] Location changed: ${event.newUrl.href} (${adapter?.id ?? 'no adapter'})`,
      );
      closeOverlay();
    });
  },
});
