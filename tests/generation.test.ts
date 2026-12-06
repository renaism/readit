import { describe, expect, it, vi } from 'vitest';
import type { NormalizedThread } from '@/adapters/types';
import {
  type GenerationCallbacks,
  type GenerationDependencies,
  runGeneration,
} from '@/lib/generation';
import type { GenerateRequest, GenerationUsage } from '@/lib/messaging';
import { DEFAULT_LLM_SETTINGS, type LLMSettings } from '@/lib/storage';
import { PromptBudgetError } from '@/pipeline';
import {
  AuthError,
  type LLMClient,
  type LLMDelta,
  type LLMStreamOptions,
  ProviderError,
} from '@/pipeline/llm/client';
import type { ChatMessage } from '@/pipeline/types';

const thread: NormalizedThread = {
  source: {
    site: 'reddit',
    url: 'https://www.reddit.com/r/test/comments/abc123/a_thread/',
    title: 'A thread',
    community: 'r/test',
  },
  root: {
    id: 'root',
    depth: 0,
    bodyMarkdown: 'The original question.',
  },
  comments: [],
};

const request: GenerateRequest = {
  type: 'readit:generate',
  requestId: 'request-1',
  thread,
};

function settings(overrides: Partial<LLMSettings> = {}): LLMSettings {
  return {
    ...DEFAULT_LLM_SETTINGS,
    apiKey: 'test-secret',
    consentGiven: true,
    ...overrides,
  };
}

function fakeClient(deltas: LLMDelta[], onStream?: () => void): LLMClient {
  return {
    async *stream(_messages: ChatMessage[], _options: LLMStreamOptions) {
      for (const delta of deltas) {
        yield delta;
        onStream?.();
      }
    },
  };
}

function failingClient(error: Error): LLMClient {
  return {
    async *stream() {
      yield { content: null, finishReason: null } satisfies LLMDelta;
      throw error;
    },
  };
}

function callbacks() {
  const state: {
    deltas: string[];
    usage?: GenerationUsage;
    error?: { code: string; message: string };
  } = { deltas: [] };

  const value: GenerationCallbacks = {
    onDelta: (text) => state.deltas.push(text),
    onDone: (usage) => {
      state.usage = usage;
    },
    onError: (code, message) => {
      state.error = { code, message };
    },
  };

  return { state, callbacks: value };
}

function dependencies(overrides: Partial<GenerationDependencies> = {}): GenerationDependencies {
  return {
    readSettings: async () => settings(),
    createClient: () => fakeClient([{ content: 'Hello', finishReason: null }]),
    prepare: vi.fn(() => ({
      messages: [
        { role: 'system', content: 'system' },
        { role: 'user', content: '{"thread":{}}' },
      ] satisfies ChatMessage[],
      warnings: [],
      stats: {
        totalComments: 0,
        filteredCount: 0,
        selectedCount: 0,
        droppedPercent: 0,
      },
      selected: [],
      thread,
    })),
    ...overrides,
  };
}

describe('runGeneration', () => {
  it('forwards deltas and the final usage', async () => {
    const { state, callbacks: hooks } = callbacks();
    const client = fakeClient([
      { content: 'Hello', finishReason: null },
      { content: ' world', finishReason: null },
      {
        content: null,
        finishReason: 'stop',
        usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 },
      },
    ]);

    await runGeneration(
      request,
      new AbortController().signal,
      hooks,
      dependencies({ createClient: () => client }),
    );

    expect(state.deltas).toEqual(['Hello', ' world']);
    expect(state.usage).toEqual({ promptTokens: 10, completionTokens: 2, totalTokens: 12 });
    expect(state.error).toBeUndefined();
  });

  it('rejects generation without consent', async () => {
    const { state, callbacks: hooks } = callbacks();
    const createClient = vi.fn();

    await runGeneration(
      request,
      new AbortController().signal,
      hooks,
      dependencies({
        readSettings: async () => settings({ consentGiven: false }),
        createClient,
      }),
    );

    expect(state.error).toMatchObject({ code: 'CONSENT_REQUIRED' });
    expect(createClient).not.toHaveBeenCalled();
  });

  it('rejects remote providers without an API key', async () => {
    const { state, callbacks: hooks } = callbacks();
    const createClient = vi.fn();

    await runGeneration(
      request,
      new AbortController().signal,
      hooks,
      dependencies({
        readSettings: async () => settings({ apiKey: '' }),
        createClient,
      }),
    );

    expect(state.error).toMatchObject({ code: 'NO_API_KEY' });
    expect(createClient).not.toHaveBeenCalled();
  });

  it('allows Ollama without an API key', async () => {
    const { state, callbacks: hooks } = callbacks();

    await runGeneration(
      request,
      new AbortController().signal,
      hooks,
      dependencies({
        readSettings: async () =>
          settings({
            provider: 'ollama',
            baseUrl: 'http://localhost:11434/v1',
            apiKey: '',
          }),
      }),
    );

    expect(state.error).toBeUndefined();
    expect(state.deltas).toEqual(['Hello']);
  });

  it('maps provider errors to stable codes', async () => {
    const { state, callbacks: hooks } = callbacks();
    const client = failingClient(new AuthError('The API key was rejected by the provider.', 401));

    await runGeneration(
      request,
      new AbortController().signal,
      hooks,
      dependencies({ createClient: () => client }),
    );

    expect(state.error).toEqual({
      code: 'AUTH_ERROR',
      message: 'The API key was rejected by the provider.',
    });
  });

  it('maps prompt budget failures to CONTEXT_TOO_LONG', async () => {
    const { state, callbacks: hooks } = callbacks();

    await runGeneration(
      request,
      new AbortController().signal,
      hooks,
      dependencies({
        prepare: () => {
          throw new PromptBudgetError(20_000, 14_000);
        },
      }),
    );

    expect(state.error).toMatchObject({ code: 'CONTEXT_TOO_LONG' });
  });

  it('maps provider finish-reason errors', async () => {
    const { state, callbacks: hooks } = callbacks();
    const client = fakeClient([{ content: null, finishReason: 'error' }]);

    await runGeneration(
      request,
      new AbortController().signal,
      hooks,
      dependencies({ createClient: () => client }),
    );

    expect(state.error).toMatchObject({ code: 'PROVIDER_ERROR' });
  });

  it('stops silently when aborted mid-stream', async () => {
    const { state, callbacks: hooks } = callbacks();
    const controller = new AbortController();
    const client = fakeClient(
      [
        { content: 'first', finishReason: null },
        { content: 'second', finishReason: null },
      ],
      () => controller.abort(),
    );

    await runGeneration(
      request,
      controller.signal,
      hooks,
      dependencies({ createClient: () => client }),
    );

    expect(state.deltas).toEqual(['first']);
    expect(state.usage).toBeUndefined();
    expect(state.error).toBeUndefined();
  });

  it('clears the API key from the retained settings after building the client', async () => {
    const { callbacks: hooks } = callbacks();
    const readSettings = settings();
    let seen: LLMSettings | undefined;

    await runGeneration(
      request,
      new AbortController().signal,
      hooks,
      dependencies({
        readSettings: async () => readSettings,
        createClient: (value) => {
          seen = value;
          return fakeClient([{ content: 'ok', finishReason: 'stop' }]);
        },
      }),
    );

    expect(seen?.apiKey).toBe('');
  });

  it('wraps unexpected errors as PROVIDER_ERROR', async () => {
    const { state, callbacks: hooks } = callbacks();

    await runGeneration(
      request,
      new AbortController().signal,
      hooks,
      dependencies({
        createClient: () => failingClient(new ProviderError('boom')),
      }),
    );

    expect(state.error).toMatchObject({ code: 'PROVIDER_ERROR', message: 'boom' });
  });
});
