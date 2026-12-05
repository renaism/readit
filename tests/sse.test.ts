import { describe, expect, it } from 'vitest';
import { parseChatChunk, parseSSE, type SSEChunk } from '@/pipeline/llm/sse';

function responseFromChunks(chunks: Array<string | Uint8Array>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream' },
  });
}

async function collect(iterable: AsyncIterable<SSEChunk>): Promise<SSEChunk[]> {
  const chunks: SSEChunk[] = [];
  for await (const chunk of iterable) {
    chunks.push(chunk);
  }
  return chunks;
}

describe('parseSSE', () => {
  it('yields parsed JSON payloads in order', async () => {
    const response = responseFromChunks([
      'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":" world"}}]}\n\n',
      'data: [DONE]\n\n',
    ]);

    const chunks = await collect(parseSSE(response));

    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.data).toEqual({ choices: [{ delta: { content: 'Hello' } }] });
    expect(chunks[1]?.data).toEqual({ choices: [{ delta: { content: ' world' } }] });
  });

  it('stops at the [DONE] sentinel', async () => {
    const response = responseFromChunks([
      'data: {"choices":[]}\n\n',
      'data: [DONE]\n\n',
      'data: {"should":"not appear"}\n\n',
    ]);

    const chunks = await collect(parseSSE(response));

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.data).toEqual({ choices: [] });
  });

  it('handles a chunk boundary in the middle of a JSON token', async () => {
    const payload = 'data: {"choices":[{"delta":{"content":"split me"}}]}\n\n';

    const chunks = await collect(
      parseSSE(
        responseFromChunks([
          payload.slice(0, 12),
          payload.slice(12, 41),
          payload.slice(41, 55),
          payload.slice(55),
        ]),
      ),
    );

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.data).toEqual({
      choices: [{ delta: { content: 'split me' } }],
    });
  });

  it('skips SSE comments and handles CRLF line endings', async () => {
    const response = responseFromChunks([
      ': keepalive\r\n\r\n',
      'data: {"ok":true}\r\n\r\n',
      ': another comment\n\n',
    ]);

    const chunks = await collect(parseSSE(response));

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.data).toEqual({ ok: true });
  });

  it('joins multiple data lines for one event', async () => {
    const response = responseFromChunks(['data: {"a":\ndata: 1}\n\n']);

    const chunks = await collect(parseSSE(response));

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.data).toEqual({ a: 1 });
  });

  it('yields an error chunk for malformed JSON and continues', async () => {
    const response = responseFromChunks([
      'data: {not json}\n\n',
      'data: {"recovered":true}\n\n',
      'data: [DONE]\n\n',
    ]);

    const chunks = await collect(parseSSE(response));

    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.error).toContain('Malformed SSE JSON');
    expect(chunks[0]?.data).toBeNull();
    expect(chunks[1]?.data).toEqual({ recovered: true });
  });

  it('flushes a final event that has no trailing blank line', async () => {
    const response = responseFromChunks(['data: {"last":true}']);

    const chunks = await collect(parseSSE(response));

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.data).toEqual({ last: true });
  });

  it('throws a typed connection error when the body is missing', async () => {
    const response = new Response(null, { status: 200 });

    await expect(collect(parseSSE(response))).rejects.toMatchObject({
      name: 'ConnectionError',
      code: 'NETWORK_ERROR',
    });
  });
});

describe('parseChatChunk', () => {
  it('extracts content, finish reason, and usage', () => {
    const parsed = parseChatChunk({
      data: {
        choices: [
          {
            delta: { content: 'Hello' },
            finish_reason: 'stop',
          },
        ],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 3,
          total_tokens: 13,
        },
      },
      raw: '{}',
    });

    expect(parsed).toEqual({
      delta: 'Hello',
      finishReason: 'stop',
      usage: { promptTokens: 10, completionTokens: 3, totalTokens: 13 },
    });
  });

  it('picks the first choice and tolerates tool-call deltas', () => {
    const parsed = parseChatChunk({
      data: {
        choices: [
          {
            delta: { content: null, tool_calls: [{ id: 'call_1' }] },
            finish_reason: null,
          },
          { delta: { content: 'second' } },
        ],
      },
      raw: '{}',
    });

    expect(parsed.delta).toBeNull();
    expect(parsed.finishReason).toBeNull();
    expect(parsed.usage).toBeNull();
  });

  it('returns nulls for malformed or empty chunks', () => {
    expect(parseChatChunk({ data: null, raw: '', error: 'bad' })).toEqual({
      delta: null,
      finishReason: null,
      usage: null,
    });
    expect(parseChatChunk({ data: {}, raw: '{}' })).toEqual({
      delta: null,
      finishReason: null,
      usage: null,
    });
  });
});
