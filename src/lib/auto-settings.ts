import type { NormalizedThread } from '@/adapters/types';
import { countThread, DEFAULT_TOKEN_BUDGET } from '@/pipeline';
import type { LLMSettings } from './storage';

export const AUTO_LIMITS = {
  targetWords: { min: 600, max: 1_800 },
  inputTokens: { min: 6_000, max: 32_000 },
  outputTokens: { min: 1_500, max: 6_000 },
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}

function roundUpTo(value: number, step: number): number {
  return Math.ceil(value / step) * step;
}

/** Count whitespace-separated words in Markdown/plain text. */
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
}

function countThreadWords(thread: NormalizedThread): number {
  let words = countWords(thread.root.bodyMarkdown);
  for (const comment of thread.comments) {
    words += countWords(comment.bodyMarkdown);
  }
  return words;
}

/**
 * Derive article length and token budgets from the parsed thread.
 *
 * Manual values are preserved; only the auto-tuned fields are replaced. The
 * function is shared by preview and generation so the previewed numbers match
 * what the provider request will actually use.
 */
export function resolveSettingsForThread(
  thread: NormalizedThread,
  settings: LLMSettings,
): LLMSettings {
  if (!settings.autoSettings) {
    return settings;
  }

  const sourceWords = countThreadWords(thread);
  const threadTokens = countThread(thread, settings.model);

  const targetWordCount = clamp(
    roundTo(sourceWords * 0.35, 50),
    AUTO_LIMITS.targetWords.min,
    AUTO_LIMITS.targetWords.max,
  );

  const maxInputTokens = clamp(
    roundUpTo(threadTokens + DEFAULT_TOKEN_BUDGET.headroom + 500, 1_000),
    AUTO_LIMITS.inputTokens.min,
    AUTO_LIMITS.inputTokens.max,
  );

  const maxOutputTokens = clamp(
    roundUpTo(targetWordCount * 1.6 + 600, 500),
    AUTO_LIMITS.outputTokens.min,
    AUTO_LIMITS.outputTokens.max,
  );

  return {
    ...settings,
    targetWordCount,
    maxInputTokens,
    maxOutputTokens,
  };
}
