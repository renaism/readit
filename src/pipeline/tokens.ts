import { countTokens as countCl100k } from 'gpt-tokenizer/encoding/cl100k_base';
import type { NormalizedThread, PostNode } from '@/adapters/types';

/** Reserved input tokens for the system prompt and model output. */
export const HEADROOM = 1_500;

const OPENAI_MODEL_PREFIX = /^(gpt-|text-|o1-|o3-)/i;

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Count input tokens for a piece of text.
 *
 * OpenAI-family model hints use `gpt-tokenizer`'s `cl100k_base` encoding.
 * Everything else (and any tokenizer failure) falls back to a rough
 * character-per-token estimate.
 */
export function countTokens(text: string, modelHint?: string): number {
  if (!text) {
    return 0;
  }

  if (modelHint && OPENAI_MODEL_PREFIX.test(modelHint)) {
    try {
      return countCl100k(text);
    } catch {
      // Fall through to the character estimate.
    }
  }

  return estimateTokens(text);
}

/** Sum the token count of every comment body. */
export function countComments(comments: PostNode[], modelHint?: string): number {
  let total = 0;
  for (const comment of comments) {
    total += countTokens(comment.bodyMarkdown, modelHint);
  }
  return total;
}

/** Sum the root post plus every comment body. */
export function countThread(thread: NormalizedThread, modelHint?: string): number {
  return (
    countTokens(thread.root.bodyMarkdown, modelHint) + countComments(thread.comments, modelHint)
  );
}

/**
 * Truncate `text` so that it fits within `maxTokens`, preserving as much as
 * possible. Returns the original string when it already fits.
 */
export function truncateToTokens(text: string, maxTokens: number, modelHint?: string): string {
  if (maxTokens <= 0) {
    return '';
  }
  if (countTokens(text, modelHint) <= maxTokens) {
    return text;
  }

  let low = 0;
  let high = text.length;
  let best = '';

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = text.slice(0, mid);
    if (countTokens(candidate, modelHint) <= maxTokens) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return best.trimEnd();
}
