import { describe, expect, it } from 'vitest';
import { estimateCostUsd, formatUsage, priceForModel } from '@/lib/pricing';

const usage = { promptTokens: 1_000, completionTokens: 500, totalTokens: 1_500 };

describe('pricing estimates', () => {
  it('matches common model families', () => {
    expect(priceForModel('gpt-4o-mini')).toEqual({ input: 0.15, output: 0.6 });
    expect(priceForModel('openai/gpt-4o-mini')).toEqual({ input: 0.15, output: 0.6 });
    expect(priceForModel('some-local-llama3.2')).toEqual({ input: 0.2, output: 0.2 });
    expect(priceForModel('unknown-model')).toBeUndefined();
  });

  it('computes a dollar estimate from input and output tokens', () => {
    expect(estimateCostUsd('gpt-4o-mini', usage)).toBeCloseTo(0.00045, 6);
  });

  it('formats token counts with and without a price', () => {
    expect(formatUsage('gpt-4o-mini', usage)).toBe('~1,500 tokens · <$0.001');
    expect(formatUsage('unknown-model', usage)).toBe('~1,500 tokens');
    expect(formatUsage('llama3.2', usage, { local: true })).toBe('~1,500 tokens');
  });
});
