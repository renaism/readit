import { createRoot, type Root } from 'react-dom/client';
import { browser } from 'wxt/browser';
import {
  createShadowRootUi,
  type ShadowRootContentScriptUi,
} from 'wxt/utils/content-script-ui/shadow-root';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { detectAdapter } from '@/adapters/registry';
import type { NormalizedThread, SiteAdapter } from '@/adapters/types';
import {
  CANCEL_MESSAGE,
  GENERATE_MESSAGE,
  GENERATION_PORT_NAME,
  type GenerationRequest,
  type GenerationResponse,
  isOpenOverlayMessage,
  OPEN_SETTINGS_MESSAGE,
  OPEN_URL_MESSAGE,
  type OpenSettingsRequest,
  type OpenUrlRequest,
  PREVIEW_MESSAGE,
  type PreviewRequest,
  type PreviewResponse,
  type PublicLLMSettings,
  STATUS_MESSAGE,
  type StatusResponse,
} from '@/lib/messaging';
import type { ThreadPreview } from '@/lib/preview';
import { readTheme, resolveTheme, saveTheme, type ThemePreference } from '@/lib/theme';
import type { SelectionStats } from '@/pipeline';
import { generationErrorFromUnknown } from '@/ui/errors';
import { Overlay, type OverlayProps, type SetupReason } from '@/ui/Overlay';
import overlayCss from '@/ui/Overlay.module.css?inline';
import { INITIAL_OVERLAY_STATE, type OverlayState, overlayReducer } from '@/ui/OverlayState';
import { showToast } from '@/ui/toast';

type OverlayUi = ShadowRootContentScriptUi<Root>;
type RuntimePort = ReturnType<typeof browser.runtime.connect>;

interface OverlayHandle {
  render(props: OverlayProps): void;
  remove(): void;
}

function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `readit-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Manual closed-shadow fallback for browsers/builds where WXT's UI helper fails. */
function createManualOverlay(): OverlayHandle {
  const host = document.createElement('div');
  host.id = 'readit-root';

  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = overlayCss;
  const container = document.createElement('div');
  shadow.append(style, container);
  document.documentElement.append(host);

  const root = createRoot(container);
  return {
    render(props) {
      root.render(<Overlay {...props} />);
    },
    remove() {
      root.unmount();
      host.remove();
    },
  };
}

async function createOverlay(
  ctx: Parameters<typeof createShadowRootUi>[0],
): Promise<OverlayHandle> {
  if (typeof createShadowRootUi === 'function') {
    let created: OverlayUi | null = null;
    try {
      let reactRoot: Root | undefined;
      created = await createShadowRootUi(ctx, {
        name: 'readit-overlay',
        position: 'overlay',
        anchor: 'body',
        append: 'last',
        zIndex: 2147483647,
        mode: 'closed',
        onMount: (container) => {
          reactRoot = createRoot(container);
          return reactRoot;
        },
        onRemove: (root) => {
          root?.unmount();
          reactRoot = undefined;
        },
      });

      created.mount();
      const ui = created;

      return {
        render(props) {
          reactRoot?.render(<Overlay {...props} />);
        },
        remove() {
          ui.remove();
        },
      };
    } catch (error) {
      console.warn('[ReadIt] createShadowRootUi failed; using the manual overlay', error);
      try {
        created?.remove();
      } catch {
        // Ignore cleanup failures; the fallback still works.
      }
    }
  }

  return createManualOverlay();
}

function statusErrorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : 'ReadIt could not read its settings.';
}

export default defineContentScript({
  matches: ['*://reddit.com/*', '*://*.reddit.com/*'],
  runAt: 'document_idle',
  cssInjectionMode: 'ui',

  async main(ctx) {
    let ui: OverlayHandle | null = null;
    let opening = false;
    let openedAtUrl: string | null = null;

    let overlayState: OverlayState = INITIAL_OVERLAY_STATE;
    let thread: NormalizedThread | undefined;
    let preview: ThreadPreview | null = null;
    let settings: PublicLLMSettings | null = null;
    let setupReason: SetupReason | null = null;
    let selectionStats: SelectionStats | undefined;
    let theme: ThemePreference = 'auto';

    let abortController: AbortController | null = null;
    let port: RuntimePort | null = null;
    let activeRequestId: string | null = null;
    let rateLimitRetryTimer: number | undefined;
    let rateLimitRetries = 0;

    const clearRateLimitRetry = () => {
      if (rateLimitRetryTimer !== undefined) {
        window.clearTimeout(rateLimitRetryTimer);
        rateLimitRetryTimer = undefined;
      }
    };

    const openSettings = () => {
      const request: OpenSettingsRequest = { type: OPEN_SETTINGS_MESSAGE };
      void browser.runtime
        .sendMessage(request)
        .then((response) => {
          if ((response as { ok?: boolean } | undefined)?.ok === false) {
            showToast('ReadIt: could not open settings');
          }
        })
        .catch((error) => {
          console.warn('[ReadIt] Could not open settings', error);
          showToast('ReadIt: could not open settings');
        });
    };

    const openSource = () => {
      const url = thread?.source.url;
      if (!url) {
        return;
      }
      const request: OpenUrlRequest = { type: OPEN_URL_MESSAGE, url };
      void browser.runtime
        .sendMessage(request)
        .then((response) => {
          if ((response as { ok?: boolean } | undefined)?.ok === false) {
            showToast('ReadIt: could not open the source thread');
          }
        })
        .catch((error) => {
          console.warn('[ReadIt] Could not open the source thread', error);
          showToast('ReadIt: could not open the source thread');
        });
    };

    const disconnectPort = () => {
      const current = port;
      port = null;
      try {
        current?.disconnect();
      } catch {
        // The port may already be gone.
      }
    };

    const cancelActiveGeneration = () => {
      const requestId = activeRequestId;
      activeRequestId = null;
      if (!requestId || !port) {
        return;
      }
      try {
        const cancel: GenerationRequest = { type: CANCEL_MESSAGE, requestId };
        port.postMessage(cancel);
      } catch {
        // The background port disappeared; nothing left to cancel.
      }
    };

    const render = () => {
      ui?.render({
        state: overlayState,
        thread,
        settings,
        setupReason,
        selectionStats,
        theme,
        onClose: closeOverlay,
        onToggleTheme: toggleTheme,
        onRegenerate: regenerate,
        onRetry: retry,
        onOpenSettings: openSettings,
        onOpenSource: openSource,
        onConfirmGenerate: confirmGenerate,
      });
    };

    const handleGenerationMessage = (raw: unknown) => {
      if (typeof raw !== 'object' || raw === null) {
        return;
      }
      const message = raw as GenerationResponse;
      if (message.requestId !== activeRequestId) {
        return;
      }

      switch (message.type) {
        case 'progress':
          selectionStats = message.stats;
          if (overlayState.state !== 'generating') {
            overlayState = { state: 'selecting' };
          }
          render();
          return;
        case 'delta':
          overlayState = overlayReducer(overlayState, { type: 'delta', text: message.text });
          render();
          return;
        case 'done': {
          const markdown = overlayState.state === 'generating' ? overlayState.accumulated : '';
          activeRequestId = null;
          rateLimitRetries = 0;
          overlayState = { state: 'done', markdown, usage: message.usage };
          render();
          return;
        }
        case 'error':
          activeRequestId = null;
          overlayState = { state: 'error', code: message.code, message: message.message };
          render();
          if (message.code === 'RATE_LIMITED' && thread && rateLimitRetries < 2) {
            rateLimitRetries += 1;
            clearRateLimitRetry();
            rateLimitRetryTimer = window.setTimeout(() => {
              rateLimitRetryTimer = undefined;
              if (ui && thread && activeRequestId === null) {
                startGeneration();
              }
            }, 5_000);
          }
          return;
        default:
          return;
      }
    };

    const ensurePort = (): RuntimePort | null => {
      if (port) {
        return port;
      }

      try {
        const created = browser.runtime.connect({ name: GENERATION_PORT_NAME });
        port = created;

        created.onMessage.addListener(handleGenerationMessage);
        created.onDisconnect.addListener(() => {
          if (port !== created) {
            return;
          }
          port = null;
          if (activeRequestId) {
            activeRequestId = null;
            overlayState = {
              state: 'error',
              code: 'NETWORK_ERROR',
              message:
                'The ReadIt background service disconnected. Reopen the overlay and try again.',
            };
            render();
          }
        });

        return created;
      } catch (error) {
        console.error('[ReadIt] Could not connect to the background service', error);
        return null;
      }
    };

    const requestPreview = async (current: NormalizedThread) => {
      if (!ui) {
        return;
      }

      overlayState = { state: 'selecting' };
      render();

      let response: PreviewResponse;
      try {
        const request: PreviewRequest = { type: PREVIEW_MESSAGE, thread: current };
        response = (await browser.runtime.sendMessage(request)) as PreviewResponse;
      } catch (error) {
        if (!ui) {
          return;
        }
        overlayState = {
          state: 'error',
          code: 'PREVIEW_ERROR',
          message: statusErrorMessage(error),
        };
        render();
        return;
      }

      if (!ui) {
        return;
      }

      if (response?.ok !== true) {
        const failure = response as Extract<PreviewResponse, { ok: false }> | undefined;
        overlayState = {
          state: 'error',
          code: failure?.code ?? 'PREVIEW_ERROR',
          message: failure?.message ?? '',
        };
        render();
        return;
      }

      preview = response.preview;
      overlayState = { state: 'preview', preview: response.preview };
      render();
    };

    const startGeneration = () => {
      if (!thread || !ui) {
        return;
      }

      clearRateLimitRetry();
      cancelActiveGeneration();
      const connection = ensurePort();
      if (!connection) {
        overlayState = {
          state: 'error',
          code: 'NETWORK_ERROR',
          message: 'Could not connect to the ReadIt background service.',
        };
        selectionStats = undefined;
        render();
        return;
      }

      const requestId = newRequestId();
      activeRequestId = requestId;
      selectionStats = undefined;
      overlayState = { state: 'selecting' };
      render();

      try {
        const request: GenerationRequest = { type: GENERATE_MESSAGE, requestId, thread };
        connection.postMessage(request);
      } catch (error) {
        activeRequestId = null;
        if (port === connection) {
          port = null;
        }
        overlayState = {
          state: 'error',
          code: 'NETWORK_ERROR',
          message: statusErrorMessage(error),
        };
        render();
      }
    };

    function confirmGenerate() {
      if (preview && thread) {
        startGeneration();
      }
    }

    const beginFlow = async (url: URL, adapter: SiteAdapter) => {
      if (!ui) {
        return;
      }

      setupReason = null;
      thread = undefined;
      preview = null;
      selectionStats = undefined;
      rateLimitRetries = 0;
      clearRateLimitRetry();
      overlayState = { state: 'idle' };
      render();

      let status: StatusResponse;
      try {
        status = (await browser.runtime.sendMessage({ type: STATUS_MESSAGE })) as StatusResponse;
      } catch (error) {
        status = { ok: false, error: statusErrorMessage(error) };
      }

      if (!ui) {
        return;
      }
      if (status?.ok !== true) {
        overlayState = {
          state: 'error',
          code: 'INVALID_SETTINGS',
          message: status && 'error' in status ? status.error : '',
        };
        render();
        return;
      }

      settings = status.settings;

      if (!settings.consentGiven) {
        setupReason = 'consent';
        overlayState = { state: 'idle' };
        render();
        return;
      }
      if (!settings.hasApiKey) {
        setupReason = 'no-key';
        overlayState = { state: 'idle' };
        render();
        return;
      }

      overlayState = { state: 'fetching' };
      render();

      abortController?.abort();
      const controller = new AbortController();
      abortController = controller;

      try {
        const raw = await adapter.fetchThread(url, {
          signal: controller.signal,
          origin: url.origin,
        });
        if (controller.signal.aborted || !ui) {
          return;
        }

        thread = adapter.normalize(raw, url);
        preview = null;
        await requestPreview(thread);
      } catch (error) {
        if (controller.signal.aborted || !ui) {
          return;
        }
        const described = generationErrorFromUnknown(error);
        overlayState = { state: 'error', code: described.code, message: described.message };
        render();
      } finally {
        if (abortController === controller) {
          abortController = null;
        }
      }
    };

    const retry = () => {
      if (!ui) {
        return;
      }
      rateLimitRetries = 0;
      clearRateLimitRetry();
      if (thread) {
        if (preview) {
          startGeneration();
        } else {
          void requestPreview(thread);
        }
        return;
      }

      const url = new URL(location.href);
      const adapter = detectAdapter(url);
      if (!adapter) {
        showToast('ReadIt: this page is no longer a supported thread');
        return;
      }
      void beginFlow(url, adapter);
    };

    const regenerate = () => {
      retry();
    };

    const toggleTheme = () => {
      const next: ThemePreference = resolveTheme(theme) === 'dark' ? 'light' : 'dark';
      theme = next;
      render();
      void saveTheme(next).catch((error) => {
        console.warn('[ReadIt] Could not save the theme preference', error);
      });
    };

    function closeOverlay() {
      abortController?.abort();
      abortController = null;
      clearRateLimitRetry();
      rateLimitRetries = 0;
      cancelActiveGeneration();
      disconnectPort();

      ui?.remove();
      ui = null;
      openedAtUrl = null;

      overlayState = INITIAL_OVERLAY_STATE;
      thread = undefined;
      preview = null;
      settings = null;
      setupReason = null;
      selectionStats = undefined;
    }

    const openOverlay = async () => {
      if (ctx.isInvalid || opening) {
        return;
      }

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

      opening = true;
      try {
        openedAtUrl = location.href;
        theme = await readTheme();
        ui = await createOverlay(ctx);
        overlayState = { state: 'idle' };
        render();
      } catch (error) {
        console.error('[ReadIt] Failed to open overlay', error);
        ui = null;
        openedAtUrl = null;
        showToast('ReadIt: failed to open overlay');
        return;
      } finally {
        opening = false;
      }

      void beginFlow(url, adapter);
    };

    const handleMessage = (message: unknown) => {
      if (isOpenOverlayMessage(message)) {
        void openOverlay();
      }
    };

    browser.runtime.onMessage.addListener(handleMessage);

    const maybeCloseOnNavigation = (newUrl?: URL) => {
      if (!ui || !openedAtUrl) {
        return;
      }
      const current = newUrl?.href ?? location.href;
      if (current !== openedAtUrl) {
        closeOverlay();
      }
    };

    const handlePopState = () => maybeCloseOnNavigation();

    ctx.addEventListener(window, 'wxt:locationchange', (event) => {
      maybeCloseOnNavigation(event.newUrl);
    });
    window.addEventListener('popstate', handlePopState);

    ctx.onInvalidated(() => {
      browser.runtime.onMessage.removeListener(handleMessage);
      window.removeEventListener('popstate', handlePopState);
      closeOverlay();
    });
  },
});
