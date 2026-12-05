import type { LLMSettings } from '@/lib/storage';
import type { ChatMessage } from '@/pipeline/types';
import {
  AuthError,
  BadRequestError,
  CancellationError,
  ConnectionError,
  isAbortError,
  type LLMClient,
  type LLMDelta,
  LLMError,
  type LLMFinishReason,
  type LLMStreamOptions,
  type LLMUsage,
  ProviderError,
  RateLimitError,
  redactSecret,
} from './client';
import { parseChatChunk, parseSSE } from './sse';

export interface OpenAIClientConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Retry only the initial request, before any streamed content arrives. */
  retry?: {
    maxRetries?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
  };
}

export interface TestConnectionResult {
  ok: boolean;
  latency: number;
  error?: string;
}

export interface TestConnectionOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TEST_TIMEOUT_MS = 10_000;
const ERROR_DETAIL_LIMIT = 300;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new BadRequestError('No provider base URL is configured.');
  }
  return `${trimmed}/chat/completions`;
}

function sanitizeMessage(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, ERROR_DETAIL_LIMIT);
}

function isContextLengthMessage(message: string): boolean {
  return /context length|context_length|maximum context|too many tokens|prompt is too long|reduce the length|context window/i.test(
    message,
  );
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) {
    return undefined;
  }

  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, Math.round(seconds * 1000));
  }

  const date = Date.parse(value);
  if (!Number.isNaN(date)) {
    return Math.max(0, date - Date.now());
  }

  return undefined;
}

async function readErrorMessage(response: Response): Promise<string> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return '';
  }

  if (!text.trim()) {
    return '';
  }

  try {
    const parsed: unknown = JSON.parse(text);
    const record = asRecord(parsed);
    const errorRecord = asRecord(record?.error);
    if (typeof errorRecord?.message === 'string') {
      return sanitizeMessage(errorRecord.message);
    }
    if (typeof record?.message === 'string') {
      return sanitizeMessage(record.message);
    }
    if (typeof record?.error === 'string') {
      return sanitizeMessage(record.error);
    }
  } catch {
    // Fall through to the raw text, which is usually a proxy error page.
  }

  return sanitizeMessage(text);
}

function errorForStatus(status: number, detail: string, response: Response): LLMError {
  const message = detail || `The provider returned HTTP ${status}.`;

  if (status === 401 || status === 403) {
    return new AuthError(message, status);
  }
  if (status === 402 || status === 429) {
    return new RateLimitError(
      message,
      status,
      parseRetryAfter(response.headers.get('retry-after')),
    );
  }
  if (status === 400) {
    return new BadRequestError(message, status, isContextLengthMessage(message));
  }
  if (status >= 500) {
    return new ProviderError(message, status);
  }
  return new ProviderError(message, status);
}

async function errorFromResponse(response: Response): Promise<LLMError> {
  return errorForStatus(response.status, await readErrorMessage(response), response);
}

function normalizeFinishReason(reason: string | null): LLMFinishReason {
  if (reason === 'stop' || reason === 'length') {
    return reason;
  }
  if (reason) {
    return 'error';
  }
  return null;
}

function normalizeUsage(usage: {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}): LLMUsage {
  const totalTokens =
    usage.totalTokens > 0 ? usage.totalTokens : usage.promptTokens + usage.completionTokens;
  return {
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    totalTokens,
  };
}

interface RetrySettings {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

function retryDelayMs(
  attempt: number,
  retryAfterMs: number | undefined,
  settings: RetrySettings,
): number {
  if (retryAfterMs !== undefined) {
    return Math.min(retryAfterMs, settings.maxDelayMs);
  }
  return Math.min(settings.baseDelayMs * 2 ** attempt, settings.maxDelayMs);
}

function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(new CancellationError());
      return;
    }

    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(new CancellationError());
    };

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Minimal OpenAI-compatible streaming client built on native `fetch`.
 *
 * Works with OpenAI, OpenRouter, Groq, Together, DeepSeek, Mistral, Ollama,
 * LM Studio, and any gateway that implements `/chat/completions` with SSE.
 */
export class OpenAIClient implements LLMClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly retry: RetrySettings;

  constructor(config: OpenAIClientConfig) {
    this.baseUrl = config.baseUrl;
    this.apiKey = config.apiKey.trim();
    this.model = config.model;
    this.retry = {
      maxRetries: config.retry?.maxRetries ?? 2,
      baseDelayMs: config.retry?.baseDelayMs ?? 500,
      maxDelayMs: config.retry?.maxDelayMs ?? 4_000,
    };
  }

  private redact(error: LLMError): LLMError {
    error.message = redactSecret(error.message, this.apiKey);
    return error;
  }

  async *stream(messages: ChatMessage[], options: LLMStreamOptions): AsyncIterable<LLMDelta> {
    const url = chatCompletionsUrl(this.baseUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }

    const body = {
      model: options.model ?? this.model,
      messages,
      temperature: options.temperature ?? 0.4,
      max_tokens: options.maxTokens ?? 4000,
      stream: true,
      stream_options: { include_usage: true },
    };

    let response: Response;
    let attempt = 0;
    while (true) {
      try {
        response = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: options.signal,
        });
      } catch (error) {
        if (options.signal.aborted || isAbortError(error)) {
          throw new CancellationError();
        }
        throw new ConnectionError(networkErrorMessage(error), error);
      }

      if (response.ok) {
        break;
      }

      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= this.retry.maxRetries) {
        throw this.redact(await errorFromResponse(response));
      }

      const delayMs = retryDelayMs(
        attempt,
        parseRetryAfter(response.headers.get('retry-after')),
        this.retry,
      );
      try {
        await response.body?.cancel();
      } catch {
        // The body may already be closed.
      }
      await waitForRetry(delayMs, options.signal);
      attempt += 1;
    }

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('text/event-stream')) {
      // Some providers answer streaming requests with a plain JSON response,
      // either as an error or because streaming is not supported.
      const detail = await readErrorMessage(response);
      throw this.redact(
        new ProviderError(
          detail || 'The provider returned a non-streaming response.',
          response.status,
        ),
      );
    }

    try {
      for await (const chunk of parseSSE(response)) {
        if (chunk.error) {
          // Malformed SSE payloads are skipped so one bad chunk cannot kill a
          // long generation.
          continue;
        }

        const parsed = parseChatChunk(chunk);
        const usage = parsed.usage ? normalizeUsage(parsed.usage) : undefined;
        if (parsed.delta === null && parsed.finishReason === null && !usage) {
          continue;
        }

        yield {
          content: parsed.delta,
          finishReason: normalizeFinishReason(parsed.finishReason),
          ...(usage ? { usage } : {}),
        };
      }
    } catch (error) {
      if (options.signal.aborted || isAbortError(error)) {
        throw new CancellationError();
      }
      if (error instanceof LLMError) {
        throw this.redact(error);
      }
      throw new ConnectionError('The provider stream ended unexpectedly.', error);
    }
  }
}

function networkErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return `Could not reach the LLM provider: ${sanitizeMessage(error.message)}`;
  }
  return 'Could not reach the LLM provider. Check the base URL and your connection.';
}

function humanizeTestError(error: unknown, timeoutMs: number): string {
  if (error instanceof LLMError) {
    return error.message;
  }
  if (isAbortError(error)) {
    return `The provider did not respond within ${Math.round(timeoutMs / 1000)} seconds.`;
  }
  if (error instanceof TypeError) {
    return 'Could not reach the provider. Check the base URL and your connection.';
  }
  if (error instanceof Error && error.message) {
    return sanitizeMessage(error.message);
  }
  return 'The connection test failed.';
}

/** Build a client from saved settings. */
export function createClientFromSettings(settings: LLMSettings): OpenAIClient {
  return new OpenAIClient({
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
  });
}

/**
 * Send a tiny non-streaming request to verify the provider, model, key, and
 * network path. Always resolves; the caller renders `error` on failure.
 */
export async function testConnection(
  settings: LLMSettings,
  options: TestConnectionOptions = {},
): Promise<TestConnectionResult> {
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TEST_TIMEOUT_MS;
  const fetchImpl = options.fetch ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (settings.apiKey.trim()) {
      headers.Authorization = `Bearer ${settings.apiKey.trim()}`;
    }

    const response = await fetchImpl(chatCompletionsUrl(settings.baseUrl), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: settings.model,
        messages: [{ role: 'user', content: 'Hi' }],
        max_tokens: 5,
        stream: false,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw await errorFromResponse(response);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ProviderError('The provider returned an invalid JSON response.', response.status);
    }

    const record = asRecord(payload);
    const choices = Array.isArray(record?.choices) ? record.choices : [];
    if (choices.length === 0) {
      throw new ProviderError('The provider responded without a completion.', response.status);
    }

    const firstChoice = asRecord(choices[0]);
    const finishReason = firstChoice?.finish_reason;
    if (!firstChoice || (finishReason != null && typeof finishReason !== 'string')) {
      throw new ProviderError('The provider returned an unexpected completion.', response.status);
    }

    return { ok: true, latency: Date.now() - startedAt };
  } catch (error) {
    return {
      ok: false,
      latency: Date.now() - startedAt,
      error: redactSecret(humanizeTestError(error, timeoutMs), settings.apiKey),
    };
  } finally {
    clearTimeout(timeout);
  }
}
