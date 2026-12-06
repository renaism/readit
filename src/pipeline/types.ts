import type { NormalizedThread, PostNode } from '@/adapters/types';

/** A single chat message passed to an LLM provider. */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Input token budget for the context pipeline. */
export interface TokenBudget {
  /** Total input budget. */
  maxInput: number;
  /** Guaranteed budget for the original post. */
  baseline: number;
  /** Reserved for the system prompt and model output. */
  headroom: number;
}

export const DEFAULT_TOKEN_BUDGET: TokenBudget = {
  maxInput: 14_000,
  baseline: 2_000,
  headroom: 1_500,
};

export interface FilterOptions {
  /** Author names to always drop (case-insensitive). */
  excludeAuthors?: string[];
  /** Drop non-OP comments shorter than this many trimmed characters. */
  minLength?: number;
  /** Deduplicate comments with identical normalized text. */
  dedupe?: boolean;
  /** Drop comments collapsed by Reddit crowd control. */
  removeCrowdControl?: boolean;
}

export const DEFAULT_EXCLUDED_AUTHORS = ['AutoModerator', 'RedditModerator'];

export const DEFAULT_FILTER_OPTIONS: Required<FilterOptions> = {
  excludeAuthors: DEFAULT_EXCLUDED_AUTHORS,
  minLength: 10,
  dedupe: true,
  removeCrowdControl: true,
};

export interface FilterResult {
  comments: PostNode[];
  warnings: string[];
  /** Number of comments supplied to the filter. */
  totalComments: number;
  /** Number of comments removed by the filter. */
  filteredCount: number;
}

export interface SelectionResult {
  /** Selected comments in tree (depth-first) order. */
  comments: PostNode[];
  warnings: string[];
}

export interface SelectionStats {
  totalComments: number;
  filteredCount: number;
  selectedCount: number;
  /** Percentage of original comment tokens that did not fit. */
  droppedPercent: number;
}

export type PromptStyle = 'explainer' | 'howto' | 'summary';

export interface PromptOptions {
  style?: PromptStyle;
  includeSourceLinks?: boolean;
  targetWordCount?: number;
  /** Extra user instructions appended to the system prompt. */
  extraInstructions?: string;
  /** Optional source URL override (defaults to `thread.source.url`). */
  sourceUrl?: string;
  /** When set, the built user message is validated against this limit. */
  maxInput?: number;
  /** Model hint used for token counting. */
  modelHint?: string;
}

export const DEFAULT_PROMPT_OPTIONS: Required<
  Pick<PromptOptions, 'style' | 'includeSourceLinks' | 'targetWordCount'>
> = {
  style: 'explainer',
  includeSourceLinks: true,
  targetWordCount: 1200,
};

export interface PrepareContextResult {
  messages: ChatMessage[];
  warnings: string[];
  stats: SelectionStats;
  /** Selected comments in tree order, after any final budget trimming. */
  selected: PostNode[];
  /** Thread with its root post capped to the baseline budget. */
  thread: NormalizedThread;
}
