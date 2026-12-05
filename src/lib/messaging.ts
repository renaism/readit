/** Messages sent from the background page to the content script. */
export const OPEN_OVERLAY_MESSAGE = 'readit:open-overlay' as const;

export interface OpenOverlayMessage {
  type: typeof OPEN_OVERLAY_MESSAGE;
}

export type BackgroundMessage = OpenOverlayMessage;

export function isOpenOverlayMessage(value: unknown): value is OpenOverlayMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    value.type === OPEN_OVERLAY_MESSAGE
  );
}
