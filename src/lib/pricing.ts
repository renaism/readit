import type { GenerationUsage } from './messaging';

interface ModelPrice {
  /** USD per 1M input tokens. */
  input: number;
  /** USD per 1M output tokens. */
  output: number;
}

/**
 * Approximate public list prices, used only for the footer estimate. Prices
 * change often; unknown models simply show their token count.
 */
const MODEL_PRICES: Array<{ match: RegExp; price: ModelPrice }> = [
  { match: /gpt-4o-mini/i, price: { input: 0.15, output: 0.6 } },
  { match: /gpt-4\.1-mini/i, price: { input: 0.4, output: 1.6 } },
  { match: /gpt-4\.1-nano/i, price: { input: 0.1, output: 0.4 } },
  { match: /gpt-4\.1/i, price: { input: 2, output: 8 } },
  { match: /gpt-4o/i, price: { input: 2.5, output: 10 } },
  { match: /gpt-4-turbo/i, price: { input: 10, output: 30 } },
  { match: /gpt-3\.5-turbo/i, price: { input: 0.5, output: 1.5 } },
  { match: /o[134](-mini)?/i, price: { input: 1.1, output: 4.4 } },
  { match: /deepseek-chat/i, price: { input: 0.27, output: 1.1 } },
  { match: /deepseek-reasoner/i, price: { input: 0.55, output: 2.19 } },
  { match: /mistral-large/i, price: { input: 2, output: 6 } },
  { match: /llama-?3/i, price: { input: 0.2, output: 0.2 } },
  { match: /gemini-1\.5-flash/i, price: { input: 0.075, output: 0.3 } },
  { match: /gemini-1\.5-pro/i, price: { input: 1.25, output: 5 } },
];

export function priceForModel(model: string): ModelPrice | undefined {
  return MODEL_PRICES.find((entry) => entry.match.test(model))?.price;
}

/** Estimated USD cost for a request, or `undefined` for unknown models. */
export function estimateCostUsd(model: string, usage: GenerationUsage): number | undefined {
  const price = priceForModel(model);
  if (!price) {
    return undefined;
  }
  return (
    (usage.promptTokens / 1_000_000) * price.input +
    (usage.completionTokens / 1_000_000) * price.output
  );
}

const integerFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const costFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

/** "~1,200 tokens · $0.006" (cost omitted for unknown or local models). */
export function formatUsage(
  model: string,
  usage: GenerationUsage,
  options: { local?: boolean } = {},
): string {
  const total = usage.totalTokens ?? usage.promptTokens + usage.completionTokens;
  const tokens = `${integerFormat.format(total)} tokens`;
  if (options.local) {
    return `~${tokens}`;
  }
  const cost = estimateCostUsd(model, usage);
  if (cost === undefined) {
    return `~${tokens}`;
  }
  const formattedCost = cost < 0.0005 ? '<$0.001' : `$${costFormat.format(cost)}`;
  return `~${tokens} · ${formattedCost}`;
}
