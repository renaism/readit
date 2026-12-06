import { describe, expect, it } from 'vitest';
import type { NormalizedThread } from '@/adapters/types';
import { buildThreadPreview, countWords } from '@/lib/preview';
import { DEFAULT_LLM_SETTINGS } from '@/lib/storage';

const thread: NormalizedThread = {
  source: {
    site: 'reddit',
    url: 'https://www.reddit.com/r/test/comments/abc123/a_thread/',
    title: 'A thread about testing',
    community: 'r/test',
  },
  root: {
    id: 'root',
    depth: 0,
    bodyMarkdown: 'This is the original post body with several words.',
  },
  comments: [
    {
      id: 'c1',
      parentId: 'root',
      depth: 1,
      author: 'user-one',
      score: 20,
      bodyMarkdown: 'This is the first useful comment with enough text.',
    },
    {
      id: 'c2',
      parentId: 'c1',
      depth: 2,
      author: 'user-two',
      score: 5,
      bodyMarkdown: 'This is a nested reply that should also be included.',
    },
  ],
};

describe('countWords', () => {
  it('counts whitespace-separated words and handles empty input', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('   \n\t ')).toBe(0);
    expect(countWords('one two three')).toBe(3);
    expect(countWords('one\n\ntwo\tthree')).toBe(3);
  });
});

describe('buildThreadPreview', () => {
  it('summarizes the prepared context without calling a provider', () => {
    const preview = buildThreadPreview(thread, {
      ...DEFAULT_LLM_SETTINGS,
      apiKey: 'test-key',
      consentGiven: true,
      maxInputTokens: 14_000,
    });

    expect(preview.totalComments).toBe(2);
    expect(preview.includedComments).toBe(2);
    expect(preview.promptTokens).toBeGreaterThan(0);
    expect(preview.sourceWords).toBe(
      countWords(
        'This is the original post body with several words. This is the first useful comment with enough text. This is a nested reply that should also be included.',
      ),
    );
  });
});
