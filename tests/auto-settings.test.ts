import { describe, expect, it } from 'vitest';
import type { NormalizedThread } from '@/adapters/types';
import { AUTO_LIMITS, resolveSettingsForThread } from '@/lib/auto-settings';
import { DEFAULT_LLM_SETTINGS, type LLMSettings } from '@/lib/storage';

function settings(overrides: Partial<LLMSettings> = {}): LLMSettings {
  return {
    ...DEFAULT_LLM_SETTINGS,
    apiKey: 'test-key',
    consentGiven: true,
    ...overrides,
  };
}

function threadWithWords(words: number, comments = 4): NormalizedThread {
  const perComment = Math.max(1, Math.floor(words / (comments + 1)));
  return {
    source: {
      site: 'reddit',
      url: 'https://www.reddit.com/r/test/comments/abc123/a_thread/',
      title: 'A thread',
      community: 'r/test',
    },
    root: {
      id: 'root',
      depth: 0,
      bodyMarkdown: 'word '.repeat(perComment),
    },
    comments: Array.from({ length: comments }, (_, index) => ({
      id: `c${index}`,
      parentId: index === 0 ? 'root' : `c${index - 1}`,
      depth: index + 1,
      bodyMarkdown: 'word '.repeat(perComment),
    })),
  };
}

describe('resolveSettingsForThread', () => {
  it('leaves manual settings untouched when auto is off', () => {
    const manual = settings({
      autoSettings: false,
      targetWordCount: 900,
      maxInputTokens: 10_000,
      maxOutputTokens: 2_000,
    });

    expect(resolveSettingsForThread(threadWithWords(2_000), manual)).toBe(manual);
  });

  it('derives bounded values from a small thread', () => {
    const resolved = resolveSettingsForThread(threadWithWords(100), settings());

    expect(resolved.autoSettings).toBe(true);
    expect(resolved.targetWordCount).toBe(AUTO_LIMITS.targetWords.min);
    expect(resolved.maxInputTokens).toBe(AUTO_LIMITS.inputTokens.min);
    expect(resolved.maxOutputTokens).toBeGreaterThanOrEqual(AUTO_LIMITS.outputTokens.min);
  });

  it('grows the budgets for a larger thread and rounds them', () => {
    const small = resolveSettingsForThread(threadWithWords(100), settings());
    const large = resolveSettingsForThread(threadWithWords(5_000), settings());

    expect(large.targetWordCount).toBeGreaterThan(small.targetWordCount);
    expect(large.maxInputTokens).toBeGreaterThan(small.maxInputTokens);
    expect(large.maxOutputTokens).toBeGreaterThan(small.maxOutputTokens);

    expect(large.targetWordCount % 50).toBe(0);
    expect(large.maxInputTokens % 1_000).toBe(0);
    expect(large.maxOutputTokens % 500).toBe(0);
    expect(large.targetWordCount).toBeLessThanOrEqual(AUTO_LIMITS.targetWords.max);
    expect(large.maxInputTokens).toBeLessThanOrEqual(AUTO_LIMITS.inputTokens.max);
    expect(large.maxOutputTokens).toBeLessThanOrEqual(AUTO_LIMITS.outputTokens.max);
  });

  it('preserves provider and non-auto article settings', () => {
    const original = settings({ temperature: 0.7, includeSourceLinks: false });
    const resolved = resolveSettingsForThread(threadWithWords(1_000), original);

    expect(resolved.provider).toBe(original.provider);
    expect(resolved.model).toBe(original.model);
    expect(resolved.apiKey).toBe(original.apiKey);
    expect(resolved.temperature).toBe(0.7);
    expect(resolved.includeSourceLinks).toBe(false);
  });
});
