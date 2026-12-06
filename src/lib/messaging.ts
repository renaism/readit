import type { NormalizedThread } from '@/adapters/types';
import type { SelectionStats } from '@/pipeline/types';
import type { ThreadPreview } from './preview';
import type { LLMSettings } from './storage';

/** Messages sent from the background page to the content script. */
export const OPEN_OVERLAY_MESSAGE = 'readit:open-overlay' as const;
/** Content-script requests handled by the background. */
export const OPEN_SETTINGS_MESSAGE = 'readit:open-settings' as const;
export const OPEN_URL_MESSAGE = 'readit:open-url' as const;
/** Question from the content script: may I generate, and with which model? */
export const STATUS_MESSAGE = 'readit:status' as const;
/** Prepare the thread and return counts without calling the LLM. */
export const PREVIEW_MESSAGE = 'readit:preview' as const;
/** Long-lived port used to stream generation deltas from background → content. */
export const GENERATION_PORT_NAME = 'readit:generation' as const;
export const GENERATE_MESSAGE = 'readit:generate' as const;
export const CANCEL_MESSAGE = 'readit:cancel' as const;
export const TEST_CONNECTION_MESSAGE = 'readit:test-connection' as const;

export interface OpenOverlayMessage {
  type: typeof OPEN_OVERLAY_MESSAGE;
}

export interface OpenSettingsRequest {
  type: typeof OPEN_SETTINGS_MESSAGE;
}

export interface OpenUrlRequest {
  type: typeof OPEN_URL_MESSAGE;
  url: string;
}

export interface StatusRequest {
  type: typeof STATUS_MESSAGE;
}

export interface PreviewRequest {
  type: typeof PREVIEW_MESSAGE;
  thread: NormalizedThread;
}

export type PreviewResponse =
  | { ok: true; preview: ThreadPreview }
  | { ok: false; code: string; message: string };

export type BackgroundMessage = OpenOverlayMessage;

export function isOpenOverlayMessage(value: unknown): value is OpenOverlayMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    value.type === OPEN_OVERLAY_MESSAGE
  );
}

export function isOpenSettingsRequest(value: unknown): value is OpenSettingsRequest {
  return isRecord(value) && value.type === OPEN_SETTINGS_MESSAGE;
}

/** Only ordinary web URLs may be opened from the overlay. */
export function isAllowedExternalUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isOpenUrlRequest(value: unknown): value is OpenUrlRequest {
  return isRecord(value) && value.type === OPEN_URL_MESSAGE && isAllowedExternalUrl(value.url);
}

export function isStatusRequest(value: unknown): value is StatusRequest {
  return isRecord(value) && value.type === STATUS_MESSAGE;
}

export function isPreviewRequest(value: unknown): value is PreviewRequest {
  return isRecord(value) && value.type === PREVIEW_MESSAGE && isNormalizedThread(value.thread);
}

/** Settings safe to hand to a content script: no API key. */
export type PublicLLMSettings = Omit<LLMSettings, 'apiKey'> & { hasApiKey: boolean };

export type StatusResponse =
  | { ok: true; settings: PublicLLMSettings }
  | { ok: false; error: string };

export interface GenerateRequest {
  type: typeof GENERATE_MESSAGE;
  requestId: string;
  thread: NormalizedThread;
  /** Public fields from the caller. The background reads the full settings. */
  settings?: PublicLLMSettings;
}

export interface CancelRequest {
  type: typeof CANCEL_MESSAGE;
  requestId: string;
}

export type GenerationRequest = GenerateRequest | CancelRequest;

export interface GenerationUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens?: number;
}

export type GenerationResponse =
  | { type: 'progress'; requestId: string; stats: SelectionStats }
  | { type: 'delta'; requestId: string; text: string }
  | { type: 'done'; requestId: string; usage?: GenerationUsage }
  | { type: 'error'; requestId: string; code: string; message: string };

export interface TestConnectionRequest {
  type: typeof TEST_CONNECTION_MESSAGE;
  /** Optional unsaved settings; omitted means "read from storage". */
  settings?: LLMSettings;
}

export interface TestConnectionResponse {
  ok: boolean;
  latency: number;
  error?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isPostNode(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.id === 'string' &&
    typeof value.depth === 'number' &&
    typeof value.bodyMarkdown === 'string'
  );
}

/** Tolerant structural check for untrusted messages from the content script. */
export function isNormalizedThread(value: unknown): value is NormalizedThread {
  if (!isRecord(value)) {
    return false;
  }

  const source = value.source;
  if (!isRecord(source)) {
    return false;
  }
  if (
    typeof source.site !== 'string' ||
    typeof source.url !== 'string' ||
    typeof source.title !== 'string'
  ) {
    return false;
  }

  if (!isPostNode(value.root)) {
    return false;
  }

  if (!Array.isArray(value.comments) || !value.comments.every(isPostNode)) {
    return false;
  }

  return true;
}

export function isGenerateRequest(value: unknown): value is GenerateRequest {
  if (!isRecord(value) || value.type !== GENERATE_MESSAGE) {
    return false;
  }
  return (
    typeof value.requestId === 'string' &&
    value.requestId.length > 0 &&
    value.requestId.length <= 200 &&
    isNormalizedThread(value.thread)
  );
}

export function isCancelRequest(value: unknown): value is CancelRequest {
  return (
    isRecord(value) &&
    value.type === CANCEL_MESSAGE &&
    typeof value.requestId === 'string' &&
    value.requestId.length > 0
  );
}

export function isGenerationRequest(value: unknown): value is GenerationRequest {
  return isGenerateRequest(value) || isCancelRequest(value);
}

export function isTestConnectionRequest(value: unknown): value is TestConnectionRequest {
  return isRecord(value) && value.type === TEST_CONNECTION_MESSAGE;
}
