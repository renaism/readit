import {
  DEFAULT_TOKEN_BUDGET,
  type PrepareContextOptions,
  type PrepareContextResult,
  PromptBudgetError,
  prepareContext,
  type SelectionStats,
  type TokenBudget,
} from '@/pipeline';
import {
  BadRequestError,
  CancellationError,
  isAbortError,
  type LLMClient,
  LLMError,
  ProviderError,
} from '@/pipeline/llm/client';
import { createClientFromSettings } from '@/pipeline/llm/openai';
import { resolveSettingsForThread } from './auto-settings';
import type { GenerateRequest, GenerationUsage } from './messaging';
import { type LLMSettings, readSettings, requiresApiKey } from './storage';

export interface GenerationCallbacks {
  onDelta(text: string): void;
  onDone(usage?: GenerationUsage): void;
  onError(code: string, message: string): void;
  /** Fired after comment selection, before the provider request starts. */
  onProgress?(stats: SelectionStats): void;
}

export interface GenerationDependencies {
  readSettings(): Promise<LLMSettings>;
  createClient(settings: LLMSettings): LLMClient;
  prepare(
    thread: GenerateRequest['thread'],
    budget: TokenBudget,
    options?: PrepareContextOptions,
  ): PrepareContextResult;
}

/** Error codes owned by the background generation flow (not the provider). */
export type GenerationErrorCode = 'CONSENT_REQUIRED' | 'NO_API_KEY' | 'INVALID_SETTINGS';

export class GenerationError extends Error {
  readonly code: GenerationErrorCode;

  constructor(code: GenerationErrorCode, message: string) {
    super(message);
    this.name = 'GenerationError';
    this.code = code;
  }
}

export const defaultGenerationDependencies: GenerationDependencies = {
  readSettings,
  createClient: createClientFromSettings,
  prepare: prepareContext,
};

export function budgetFromSettings(settings: LLMSettings): TokenBudget {
  return {
    ...DEFAULT_TOKEN_BUDGET,
    maxInput: settings.maxInputTokens,
  };
}

export function promptOptionsFromSettings(settings: LLMSettings): PrepareContextOptions {
  return {
    modelHint: settings.model,
    prompt: {
      style: settings.style,
      includeSourceLinks: settings.includeSourceLinks,
      targetWordCount: settings.targetWordCount,
      modelHint: settings.model,
    },
  };
}

function unexpectedErrorMessage(error: unknown): string {
  if (error instanceof BadRequestError) {
    return error.message;
  }
  if (error instanceof Error && error.message) {
    return error.message.slice(0, 500);
  }
  return 'The article could not be generated.';
}

/**
 * Run one generation request: check consent/key, prepare the prompt, stream
 * provider deltas to the caller, and map failures to stable UI error codes.
 *
 * Cancellation is silent: the caller has already told the UI to stop.
 */
export async function runGeneration(
  request: GenerateRequest,
  signal: AbortSignal,
  callbacks: GenerationCallbacks,
  dependencies: GenerationDependencies = defaultGenerationDependencies,
): Promise<void> {
  try {
    const settings = await dependencies.readSettings();

    if (!settings.consentGiven) {
      throw new GenerationError(
        'CONSENT_REQUIRED',
        'Confirm that thread content may be sent to your LLM provider before generating.',
      );
    }
    if (!settings.baseUrl.trim()) {
      throw new GenerationError('INVALID_SETTINGS', 'No provider base URL is configured.');
    }
    if (!settings.model.trim()) {
      throw new GenerationError('INVALID_SETTINGS', 'No model is configured.');
    }
    if (requiresApiKey(settings) && !settings.apiKey.trim()) {
      throw new GenerationError(
        'NO_API_KEY',
        'Configure an API key in ReadIt settings to continue.',
      );
    }

    const effectiveSettings = resolveSettingsForThread(request.thread, settings);
    const prepared = dependencies.prepare(
      request.thread,
      budgetFromSettings(effectiveSettings),
      promptOptionsFromSettings(effectiveSettings),
    );

    callbacks.onProgress?.(prepared.stats);

    const client = dependencies.createClient(settings);
    const model = settings.model;
    const temperature = settings.temperature;
    const maxTokens = settings.maxOutputTokens;

    // The client has copied the key it needs; drop the retained copy promptly.
    settings.apiKey = '';

    let usage: GenerationUsage | undefined;
    for await (const delta of client.stream(prepared.messages, {
      model,
      temperature,
      maxTokens,
      signal,
    })) {
      if (signal.aborted) {
        throw new CancellationError();
      }

      if (delta.content) {
        callbacks.onDelta(delta.content);
      }

      if (delta.usage) {
        usage = {
          promptTokens: delta.usage.promptTokens,
          completionTokens: delta.usage.completionTokens,
          totalTokens: delta.usage.totalTokens,
        };
      }

      if (delta.finishReason === 'error') {
        throw new ProviderError('The provider stopped the response unexpectedly.');
      }
    }

    if (signal.aborted) {
      throw new CancellationError();
    }

    callbacks.onDone(usage);
  } catch (error) {
    if (signal.aborted || error instanceof CancellationError || isAbortError(error)) {
      return;
    }
    if (error instanceof GenerationError) {
      callbacks.onError(error.code, error.message);
      return;
    }
    if (error instanceof PromptBudgetError) {
      callbacks.onError('CONTEXT_TOO_LONG', error.message);
      return;
    }
    if (error instanceof LLMError) {
      callbacks.onError(error.code, error.message);
      return;
    }
    callbacks.onError('PROVIDER_ERROR', unexpectedErrorMessage(error));
  }
}
