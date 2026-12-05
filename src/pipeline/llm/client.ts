import type { ChatMessage } from '@/pipeline/types';

/** Normalized finish reason surfaced to the UI and the background entrypoint. */
export type LLMFinishReason = 'stop' | 'length' | 'error' | null;

export interface LLMUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface LLMDelta {
  content: string | null;
  finishReason: LLMFinishReason;
  usage?: LLMUsage;
}

export interface LLMStreamOptions {
  model?: string;
  temperature: number;
  maxTokens: number;
  signal: AbortSignal;
}

export interface LLMClient {
  stream(messages: ChatMessage[], options: LLMStreamOptions): AsyncIterable<LLMDelta>;
}

/** Error codes shared with the content-script overlay state machine. */
export type LLMErrorCode =
  | 'AUTH_ERROR'
  | 'RATE_LIMITED'
  | 'BAD_REQUEST'
  | 'CONTEXT_TOO_LONG'
  | 'PROVIDER_ERROR'
  | 'NETWORK_ERROR'
  | 'CANCELLED';

export interface LLMErrorOptions {
  status?: number;
  retryAfterMs?: number;
  cause?: unknown;
}

/** Base class for every provider error. Messages never contain credentials. */
export class LLMError extends Error {
  readonly code: LLMErrorCode;
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(code: LLMErrorCode, message: string, options: LLMErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'LLMError';
    this.code = code;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
  }
}

/** The provider rejected the API key (HTTP 401/403). */
export class AuthError extends LLMError {
  constructor(message = 'The API key was rejected by the provider.', status = 401) {
    super('AUTH_ERROR', message, { status });
    this.name = 'AuthError';
  }
}

/** The provider is rate limiting or the account is out of credit. */
export class RateLimitError extends LLMError {
  constructor(
    message = 'The provider rate-limited the request.',
    status = 429,
    retryAfterMs?: number,
  ) {
    super('RATE_LIMITED', message, { status, retryAfterMs });
    this.name = 'RateLimitError';
  }
}

/** The request was rejected as invalid; may indicate a context-length overflow. */
export class BadRequestError extends LLMError {
  readonly contextTooLong: boolean;

  constructor(
    message = 'The provider rejected the request.',
    status = 400,
    contextTooLong = false,
  ) {
    super(contextTooLong ? 'CONTEXT_TOO_LONG' : 'BAD_REQUEST', message, { status });
    this.name = 'BadRequestError';
    this.contextTooLong = contextTooLong;
  }
}

/** The provider returned a 5xx response or an unexpected payload. */
export class ProviderError extends LLMError {
  constructor(message = 'The LLM provider returned an error.', status?: number) {
    super('PROVIDER_ERROR', message, { status });
    this.name = 'ProviderError';
  }
}

/** The provider could not be reached at all. */
export class ConnectionError extends LLMError {
  constructor(message = 'Could not reach the LLM provider.', cause?: unknown) {
    super('NETWORK_ERROR', message, { cause });
    this.name = 'ConnectionError';
  }
}

/** The caller aborted the request (overlay closed, cancel message, ...). */
export class CancellationError extends LLMError {
  constructor(message = 'The request was cancelled.') {
    super('CANCELLED', message);
    this.name = 'CancellationError';
  }
}

/** True for DOM `AbortError`s and anything raised after a signal was aborted. */
export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

/** Mask a key for diagnostics. Never returns the full secret. */
export function redactApiKey(apiKey: string): string {
  if (!apiKey) {
    return '';
  }
  if (apiKey.length <= 8) {
    return '***';
  }
  return `${apiKey.slice(0, 3)}…${apiKey.slice(-4)}`;
}

/** Replace every occurrence of a secret in a message. */
export function redactSecret(message: string, secret: string): string {
  if (!secret) {
    return message;
  }
  return message.split(secret).join('[redacted]');
}
