import { ConnectionError } from './client';

/** One decoded Server-Sent Events payload. */
export interface SSEChunk {
  /** Parsed JSON payload, or `null` when the payload was malformed. */
  data: unknown;
  /** Raw `data:` payload, useful for diagnostics and tests. */
  raw: string;
  /** Set when the payload could not be parsed as JSON. */
  error?: string;
}

export interface ParsedChatChunk {
  delta: string | null;
  finishReason: string | null;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  } | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function toNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function malformedChunk(raw: string, error: unknown): SSEChunk {
  const message = error instanceof Error ? error.message : 'unknown parse error';
  return {
    data: null,
    raw,
    error: `Malformed SSE JSON: ${message}`,
  };
}

/**
 * Parse an SSE response body into JSON payloads.
 *
 * - Handles chunk boundaries in the middle of a line or JSON token.
 * - Accepts LF and CRLF line endings.
 * - Skips `:` comment lines as required by the SSE spec.
 * - Stops cleanly on the `data: [DONE]` sentinel.
 * - Yields an `error` chunk for malformed JSON and keeps reading.
 */
export async function* parseSSE(response: Response): AsyncGenerator<SSEChunk, void, void> {
  if (!response.body) {
    throw new ConnectionError('The provider returned an empty response body.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let dataLines: string[] = [];
  let firstLine = true;

  const makeChunk = (): SSEChunk | 'done' | null => {
    if (dataLines.length === 0) {
      return null;
    }

    const raw = dataLines.join('\n');
    dataLines = [];

    if (raw.trim() === '[DONE]') {
      return 'done';
    }

    try {
      return { data: JSON.parse(raw), raw };
    } catch (error) {
      return malformedChunk(raw, error);
    }
  };

  const consumeLine = (line: string): SSEChunk | 'done' | null => {
    if (line === '') {
      return makeChunk();
    }

    // SSE comments (`: keepalive`) are not data.
    if (line.startsWith(':')) {
      return null;
    }

    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    if (field !== 'data') {
      return null;
    }

    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    dataLines.push(value);
    return null;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      let text = decoder.decode(value, { stream: true });
      if (firstLine) {
        text = text.replace(/^\uFEFF/, '');
        firstLine = false;
      }
      buffer += text;

      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        let line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (line.endsWith('\r')) {
          line = line.slice(0, -1);
        }

        const chunk = consumeLine(line);
        if (chunk === 'done') {
          return;
        }
        if (chunk) {
          yield chunk;
        }

        newline = buffer.indexOf('\n');
      }
    }

    buffer += decoder.decode();
    if (buffer.length > 0) {
      const line = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer;
      const chunk = consumeLine(line);
      if (chunk === 'done') {
        return;
      }
      if (chunk) {
        yield chunk;
      }
    }

    // A final event is allowed to end without a trailing blank line.
    const finalChunk = makeChunk();
    if (finalChunk !== 'done' && finalChunk) {
      yield finalChunk;
    }
  } finally {
    await cancelReader(reader);
    reader.releaseLock();
  }
}

async function cancelReader(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  try {
    await reader.cancel();
  } catch {
    // The stream may already be closed/cancelled by the abort signal.
  }
}

/**
 * Extract the fields ReadIt needs from an OpenAI chat.completions chunk.
 * Tool-call deltas are intentionally ignored but tolerated.
 */
export function parseChatChunk(chunk: SSEChunk): ParsedChatChunk {
  if (chunk.error || chunk.data === null) {
    return { delta: null, finishReason: null, usage: null };
  }

  const record = asRecord(chunk.data);
  const choices = Array.isArray(record?.choices) ? record.choices : [];
  const firstChoice = asRecord(choices[0]);
  const deltaRecord = asRecord(firstChoice?.delta);

  const delta = typeof deltaRecord?.content === 'string' ? deltaRecord.content : null;
  const finishReason =
    typeof firstChoice?.finish_reason === 'string' ? firstChoice.finish_reason : null;

  const usageRecord = asRecord(record?.usage);
  const usage = usageRecord
    ? {
        promptTokens: toNumber(usageRecord.prompt_tokens),
        completionTokens: toNumber(usageRecord.completion_tokens),
        totalTokens: toNumber(usageRecord.total_tokens),
      }
    : null;

  return { delta, finishReason, usage };
}
