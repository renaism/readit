import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { OPEN_OVERLAY_MESSAGE } from '@/lib/messaging';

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
});
