import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LLM_SETTINGS, type LLMSettings } from '@/lib/storage';
import { AuthError, type LLMDelta, ProviderError, RateLimitError } from '@/pipeline/llm/client';
import { OpenAIClient, testConnection } from '@/pipeline/llm/openai';
import type { ChatMessage } from '@/pipeline/types';

interface RecordedRequest {
  headers: IncomingHttpHeaders;
  body: string;
}

interface TestServer {
  url: string;
  requests: RecordedRequest[];
  close(): Promise<void>;
}

const servers: TestServer[] = [];

async function startServer(
  handler: (request: RecordedRequest, response: ServerResponse) => void,
): Promise<TestServer> {
  const requests: RecordedRequest[] = [];

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    req.on('end', () => {
      const recorded: RecordedRequest = {
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      requests.push(recorded);
      handler(recorded, res);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Test server did not bind to a port.');
  }

  const handle: TestServer = {
    url: `http://127.0.0.1:${address.port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };

  servers.push(handle);
  return handle;
}

function settings(overrides: Partial<LLMSettings> = {}): LLMSettings {
  return {
    ...DEFAULT_LLM_SETTINGS,
    apiKey: 'sk-test-secret',
    consentGiven: true,
    ...overrides,
  };
}

function startSseServer(chunks: string[]): Promise<TestServer> {
  return startServer((_request, response) => {
    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    response.flushHeaders();
    for (const chunk of chunks) {
      response.write(chunk);
    }
    response.end();
  });
}

function startJsonServer(status: number, payload: unknown, headers: Record<string, string> = {}) {
  return startServer((_request, response) => {
    response.writeHead(status, {
      'content-type': 'application/json',
      ...headers,
    });
    response.end(JSON.stringify(payload));
  });
}

async function collectDeltas(client: OpenAIClient, messages: ChatMessage[]): Promise<LLMDelta[]> {
  const deltas: LLMDelta[] = [];
  for await (const delta of client.stream(messages, {
    temperature: 0.4,
    maxTokens: 100,
    signal: new AbortController().signal,
  })) {
    deltas.push(delta);
  }
  return deltas;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

describe('OpenAIClient against a mock SSE server', () => {
  it('streams deltas in order and parses usage', async () => {
    const server = await startSseServer([
      'data: {"id":"1","choices":[{"delta":{"content":"Hello"},"finish_reason":null}]}\n\n',
      'data: {"id":"1","choices":[{"delta":{"content":", world"},"finish_reason":null}]}\n\n',
      'data: {"id":"1","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}\n\n',
      'data: [DONE]\n\n',
    ]);

    const client = new OpenAIClient({
      baseUrl: server.url,
      apiKey: 'sk-test-secret',
      model: 'test-model',
    });
    const messages: ChatMessage[] = [{ role: 'user', content: 'hi' }];

    const deltas = await collectDeltas(client, messages);

    expect(deltas.map((delta) => delta.content)).toEqual(['Hello', ', world', null]);
    expect(deltas[2]?.finishReason).toBe('stop');
    expect(deltas[2]?.usage).toEqual({
      promptTokens: 10,
      completionTokens: 2,
      totalTokens: 12,
    });

    const request = server.requests[0];
    expect(request?.headers.authorization).toBe('Bearer sk-test-secret');
    expect(request?.headers.accept).toBe('text/event-stream');
    const body = JSON.parse(request?.body ?? '{}') as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'test-model',
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 100,
      temperature: 0.4,
    });
  });

  it('skips malformed chunks without breaking the stream', async () => {
    const server = await startSseServer([
      'data: {not json}\n\n',
      'data: {"choices":[{"delta":{"content":"recovered"}}]}\n\n',
      'data: [DONE]\n\n',
    ]);

    const client = new OpenAIClient({
      baseUrl: server.url,
      apiKey: 'sk-test-secret',
      model: 'test-model',
    });

    const deltas = await collectDeltas(client, [{ role: 'user', content: 'hi' }]);

    expect(deltas.map((delta) => delta.content)).toEqual(['recovered']);
  });

  it('retries a transient 5xx before streaming begins', async () => {
    let attempts = 0;
    const server = await startServer((_request, response) => {
      attempts += 1;
      if (attempts === 1) {
        response.writeHead(500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'temporary failure' } }));
        return;
      }

      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end('data: {"choices":[{"delta":{"content":"after retry"}}]}\n\ndata: [DONE]\n\n');
    });

    const client = new OpenAIClient({
      baseUrl: server.url,
      apiKey: 'sk-test-secret',
      model: 'test-model',
      retry: { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 1 },
    });

    const deltas = await collectDeltas(client, [{ role: 'user', content: 'hi' }]);

    expect(deltas.map((delta) => delta.content)).toEqual(['after retry']);
    expect(server.requests).toHaveLength(2);
  });

  it('testConnection succeeds and sends a tiny non-streaming request', async () => {
    const server = await startJsonServer(200, {
      id: 'chatcmpl-test',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Hi' } }],
    });

    const result = await testConnection(settings({ baseUrl: server.url, model: 'test-model' }));

    expect(result.ok).toBe(true);
    expect(result.latency).toBeGreaterThanOrEqual(0);
    expect(result.error).toBeUndefined();

    const request = server.requests[0];
    const body = JSON.parse(request?.body ?? '{}') as Record<string, unknown>;
    expect(body).toMatchObject({
      model: 'test-model',
      max_tokens: 5,
      stream: false,
      messages: [{ role: 'user', content: 'Hi' }],
    });
  });

  it('testConnection returns a readable error instead of throwing', async () => {
    const server = await startJsonServer(401, {
      error: { message: 'Incorrect API key provided' },
    });

    const result = await testConnection(settings({ baseUrl: server.url }));

    expect(result.ok).toBe(false);
    expect(result.error).toBe('Incorrect API key provided');
  });

  it.each([
    [401, 'AUTH_ERROR', AuthError],
    [402, 'RATE_LIMITED', RateLimitError],
    [429, 'RATE_LIMITED', RateLimitError],
    [400, 'CONTEXT_TOO_LONG', null],
    [500, 'PROVIDER_ERROR', ProviderError],
  ])('maps HTTP %i to %s', async (status, code, errorClass) => {
    const message =
      status === 400
        ? "This model's maximum context length is 8192 tokens."
        : `Provider failure ${status}`;
    const server = await startJsonServer(
      status,
      { error: { message } },
      status === 429 ? { 'retry-after': '2' } : {},
    );
    const client = new OpenAIClient({
      baseUrl: server.url,
      apiKey: 'sk-test-secret',
      model: 'test-model',
      retry: { maxRetries: 0 },
    });
    let captured: unknown;
    try {
      await collectDeltas(client, [{ role: 'user', content: 'hi' }]);
    } catch (error) {
      captured = error;
    }

    expect(captured).toMatchObject({ code });
    if (errorClass) {
      expect(captured).toBeInstanceOf(errorClass);
    }
    if (status === 429) {
      expect(captured).toMatchObject({ retryAfterMs: 2_000 });
    }
  });

  it('stops iteration when the caller aborts', async () => {
    const server = await startServer((_request, response) => {
      response.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      response.flushHeaders();
      response.write('data: {"choices":[{"delta":{"content":"first"}}]}\n\n');
      // Intentionally keep the connection open until the client aborts.
    });

    const controller = new AbortController();
    const client = new OpenAIClient({
      baseUrl: server.url,
      apiKey: 'sk-test-secret',
      model: 'test-model',
    });
    const iterator = client
      .stream([{ role: 'user', content: 'hi' }], {
        temperature: 0.4,
        maxTokens: 100,
        signal: controller.signal,
      })
      [Symbol.asyncIterator]();

    const first = await iterator.next();
    expect(first.value?.content).toBe('first');

    controller.abort();
    await expect(iterator.next()).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('never leaks the API key into errors or logs', async () => {
    const secret = 'sk-super-secret-value-123';
    const server = await startJsonServer(401, {
      error: { message: `The provided API key ${secret} is invalid.` },
    });
    const logs: string[] = [];
    const logSpies = [
      vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(' '));
      }),
      vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(' '));
      }),
      vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(' '));
      }),
      vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(' '));
      }),
    ];

    const client = new OpenAIClient({
      baseUrl: server.url,
      apiKey: secret,
      model: 'test-model',
    });

    let captured: unknown;
    try {
      await collectDeltas(client, [{ role: 'user', content: 'hi' }]);
    } catch (error) {
      captured = error;
    }

    const serializedError = captured instanceof Error ? captured.message : String(captured);
    expect(serializedError).not.toContain(secret);
    expect(serializedError).toContain('[redacted]');

    const testResult = await testConnection(settings({ baseUrl: server.url, apiKey: secret }));
    expect(testResult.ok).toBe(false);
    expect(testResult.error).not.toContain(secret);
    expect(testResult.error).toContain('[redacted]');

    expect(logs.join('\n')).not.toContain(secret);

    for (const spy of logSpies) {
      spy.mockRestore();
    }
  });
});
