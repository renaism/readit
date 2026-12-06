import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { runGeneration } from '@/lib/generation';
import {
  GENERATION_PORT_NAME,
  type GenerationResponse,
  isCancelRequest,
  isGenerateRequest,
  isOpenSettingsRequest,
  isOpenUrlRequest,
  isPreviewRequest,
  isStatusRequest,
  isTestConnectionRequest,
  OPEN_OVERLAY_MESSAGE,
} from '@/lib/messaging';
import { buildThreadPreview } from '@/lib/preview';
import { migrateSettings, publicSettings, readSettings, requiresApiKey } from '@/lib/storage';
import { PromptBudgetError } from '@/pipeline';
import { testConnection } from '@/pipeline/llm/openai';

async function requestOverlay(tabId: number | undefined): Promise<void> {
  if (tabId === undefined) {
    return;
  }

  try {
    await browser.tabs.sendMessage(tabId, { type: OPEN_OVERLAY_MESSAGE });
  } catch {
    // The content script only runs on Reddit, so this is expected elsewhere.
    console.info('[ReadIt] No content script on the active tab');
  }
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export default defineBackground(() => {
  console.info('[ReadIt] Background started');

  browser.action.onClicked.addListener((tab) => {
    void requestOverlay(tab.id);
  });

  browser.commands.onCommand.addListener((command) => {
    if (command !== 'open-overlay') {
      return;
    }

    void browser.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => requestOverlay(tab?.id));
  });

  /**
   * Active generations keyed by request id. A request can be cancelled either
   * by a `cancel` message or by its port disconnecting.
   */
  const controllers = new Map<string, AbortController>();

  const cancelGeneration = (requestId: string): void => {
    const controller = controllers.get(requestId);
    if (controller) {
      controller.abort();
      controllers.delete(requestId);
    }
  };

  // A long-lived port is used instead of one-off messages because a generation
  // produces many incremental responses. See OVERVIEW §7.3.
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== GENERATION_PORT_NAME) {
      return;
    }

    const requestIds = new Set<string>();

    const send = (response: GenerationResponse): void => {
      try {
        port.postMessage(response);
      } catch {
        // The overlay/port may have closed mid-stream.
      }
    };

    port.onMessage.addListener((message: unknown) => {
      if (isCancelRequest(message)) {
        cancelGeneration(message.requestId);
        return;
      }

      if (!isGenerateRequest(message)) {
        return;
      }

      const { requestId } = message;
      cancelGeneration(requestId);

      const controller = new AbortController();
      controllers.set(requestId, controller);
      requestIds.add(requestId);

      void runGeneration(message, controller.signal, {
        onProgress: (stats) => send({ type: 'progress', requestId, stats }),
        onDelta: (text) => send({ type: 'delta', requestId, text }),
        onDone: (usage) => send({ type: 'done', requestId, usage }),
        onError: (code, errorMessage) =>
          send({ type: 'error', requestId, code, message: errorMessage }),
      }).finally(() => {
        requestIds.delete(requestId);
        if (controllers.get(requestId) === controller) {
          controllers.delete(requestId);
        }
      });
    });

    port.onDisconnect.addListener(() => {
      for (const requestId of requestIds) {
        cancelGeneration(requestId);
      }
      requestIds.clear();
    });
  });

  browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (isOpenSettingsRequest(message)) {
      void browser.runtime.openOptionsPage().then(
        () => sendResponse({ ok: true }),
        (error: unknown) => {
          console.warn('[ReadIt] Could not open settings', error);
          sendResponse({ ok: false, error: errorMessage(error, 'Could not open settings.') });
        },
      );
      return true;
    }

    if (isOpenUrlRequest(message)) {
      void browser.tabs.create({ url: message.url }).then(
        () => sendResponse({ ok: true }),
        (error: unknown) => {
          console.warn('[ReadIt] Could not open URL', error);
          sendResponse({ ok: false, error: errorMessage(error, 'Could not open the link.') });
        },
      );
      return true;
    }

    if (isPreviewRequest(message)) {
      void (async () => {
        try {
          const settings = await readSettings();
          if (!settings.consentGiven) {
            sendResponse({
              ok: false,
              code: 'CONSENT_REQUIRED',
              message:
                'Confirm that thread content may be sent to your LLM provider before generating.',
            });
            return;
          }
          if (!settings.baseUrl.trim() || !settings.model.trim()) {
            sendResponse({
              ok: false,
              code: 'INVALID_SETTINGS',
              message: 'The provider settings are incomplete.',
            });
            return;
          }
          if (requiresApiKey(settings) && !settings.apiKey.trim()) {
            sendResponse({
              ok: false,
              code: 'NO_API_KEY',
              message: 'Configure an API key in ReadIt settings to continue.',
            });
            return;
          }

          sendResponse({ ok: true, preview: buildThreadPreview(message.thread, settings) });
        } catch (error) {
          sendResponse({
            ok: false,
            code: error instanceof PromptBudgetError ? 'CONTEXT_TOO_LONG' : 'PREVIEW_ERROR',
            message: errorMessage(error, 'Could not prepare this thread.'),
          });
        }
      })();
      return true;
    }

    if (isStatusRequest(message)) {
      void (async () => {
        try {
          sendResponse({ ok: true, settings: publicSettings(await readSettings()) });
        } catch (error) {
          sendResponse({
            ok: false,
            error: error instanceof Error ? error.message : 'Could not read ReadIt settings.',
          });
        }
      })();
      return true;
    }

    if (isCancelRequest(message)) {
      cancelGeneration(message.requestId);
      return false;
    }

    if (isTestConnectionRequest(message)) {
      void (async () => {
        try {
          const settings = message.settings
            ? migrateSettings(message.settings)
            : await readSettings();
          sendResponse(await testConnection(settings));
        } catch (error) {
          sendResponse({
            ok: false,
            latency: 0,
            error: error instanceof Error ? error.message : 'The connection test failed.',
          });
        }
      })();
      return true;
    }

    return false;
  });
});
