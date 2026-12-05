import { describe, expect, it } from 'vitest';
import type { NormalizedThread } from '@/adapters/types';
import { countComments, countThread, countTokens, HEADROOM, truncateToTokens } from '@/pipeline';

const thread: NormalizedThread = {
  source: { site: 'test', url: 'https://example.com', title: 'Title' },
  root: { id: 'root', depth: 0, bodyMarkdown: 'Original post body.', isOP: true },
  comments: [
    { id: 'c1', parentId: 'root', depth: 1, bodyMarkdown: 'First comment.' },
    { id: 'c2', parentId: 'root', depth: 1, bodyMarkdown: 'Second comment.' },
  ],
};

describe('countTokens', () => {
  it('returns zero for empty text', () => {
    expect(countTokens('')).toBe(0);
    expect(countTokens('', 'gpt-4o-mini')).toBe(0);
  });

  it('uses cl100k_base for OpenAI-family model hints', () => {
    expect(countTokens('hello world', 'gpt-4o-mini')).toBe(2);
  });

  it('falls back to a character estimate for other models', () => {
    expect(countTokens('hello world', 'claude-3-5-sonnet')).toBe(3);
    expect(countTokens('hello world')).toBe(3);
  });
});

describe('countComments and countThread', () => {
  it('sums comment bodies', () => {
    expect(countComments(thread.comments)).toBe(
      countTokens('First comment.') + countTokens('Second comment.'),
    );
  });

  it('includes the root post', () => {
    expect(countThread(thread)).toBe(
      countTokens('Original post body.') + countComments(thread.comments),
    );
  });
});

describe('headroom', () => {
  it('defaults to 1500 tokens', () => {
    expect(HEADROOM).toBe(1_500);
  });
});

describe('truncateToTokens', () => {
  it('leaves short text unchanged', () => {
    expect(truncateToTokens('short', 100)).toBe('short');
  });

  it('truncates to fit the limit', () => {
    const text = 'word '.repeat(500);
    const truncated = truncateToTokens(text, 50);
    expect(countTokens(truncated)).toBeLessThanOrEqual(50);
    expect(truncated.length).toBeLessThan(text.length);
  });

  it('returns an empty string for a zero budget', () => {
    expect(truncateToTokens('anything', 0)).toBe('');
  });
});
