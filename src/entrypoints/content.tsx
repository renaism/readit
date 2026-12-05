import { createRoot, type Root } from 'react-dom/client';
import { browser } from 'wxt/browser';
import {
  createShadowRootUi,
  type ShadowRootContentScriptUi,
} from 'wxt/utils/content-script-ui/shadow-root';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { detectAdapter } from '@/adapters/registry';
import type { NormalizedThread } from '@/adapters/types';
import { isOpenOverlayMessage } from '@/lib/messaging';
import { DEFAULT_TOKEN_BUDGET, prepareContext } from '@/pipeline';
import { Overlay } from '@/ui/Overlay';
import { showToast } from '@/ui/toast';

type OverlayUi = ShadowRootContentScriptUi<Root>;

interface OverlayState {
  status?: string;
  thread?: NormalizedThread;
  error?: string;
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'ReadIt could not read this thread.';
}

export default defineContentScript({
  matches: ['*://reddit.com/*', '*://*.reddit.com/*'],
  runAt: 'document_idle',
  cssInjectionMode: 'ui',

  async main(ctx) {
    let ui: OverlayUi | null = null;
    let opening = false;
    let abortController: AbortController | null = null;
    let state: OverlayState = {};

    const handleContinue = () => {
      if (!state.thread) {
        return;
      }

      try {
        const { stats, warnings } = prepareContext(state.thread, DEFAULT_TOKEN_BUDGET);
        console.info('[ReadIt] Prepared context', stats, warnings);
        showToast(
          `ReadIt: selected ${stats.selectedCount} of ${stats.totalComments} comments for the prompt`,
        );
      } catch (error) {
        console.error('[ReadIt] Failed to prepare context', error);
        showToast('ReadIt: could not prepare this thread');
      }
    };

    const closeOverlay = () => {
      abortController?.abort();
      abortController = null;
      ui?.remove();
      ui = null;
    };

    const renderOverlay = () => {
      ui?.mounted?.render(
        <Overlay onClose={closeOverlay} onContinue={handleContinue} {...state} />,
      );
    };

    const openOverlay = async () => {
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
            root.render(<Overlay onClose={closeOverlay} onContinue={handleContinue} {...state} />);
            return root;
          },
          onRemove: (root) => {
            root?.unmount();
          },
        });

        created.mount();
        ui = created;
        // State may have changed while the shadow root was being created.
        renderOverlay();
      } catch (error) {
        console.error('[ReadIt] Failed to open overlay', error);
        showToast('ReadIt: failed to open overlay');
      } finally {
        opening = false;
      }
    };

    const handleAction = async () => {
      if (ui) {
        closeOverlay();
        return;
      }

      const url = new URL(location.href);
      const adapter = detectAdapter(url);
      if (!adapter) {
        console.info('[ReadIt] No adapter registered for this page:', location.href);
        showToast('ReadIt: unsupported page');
        return;
      }

      state = { status: 'Fetching thread…' };
      await openOverlay();
      if (!ui) {
        return;
      }

      abortController?.abort();
      const controller = new AbortController();
      abortController = controller;

      try {
        const raw = await adapter.fetchThread(url, {
          signal: controller.signal,
          origin: url.origin,
        });
        if (controller.signal.aborted) {
          return;
        }

        const thread = adapter.normalize(raw, url);
        console.info('[ReadIt] Normalized thread', thread);
        state = { thread };
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        console.error('[ReadIt] Failed to fetch thread', error);
        state = { error: describeError(error) };
      } finally {
        if (abortController === controller) {
          abortController = null;
        }
        renderOverlay();
      }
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
      closeOverlay();
      state = {};
      const adapter = detectAdapter(event.newUrl);
      console.debug(
        `[ReadIt] Location changed: ${event.newUrl.href} (${adapter?.id ?? 'no adapter'})`,
      );
    });
  },
});
