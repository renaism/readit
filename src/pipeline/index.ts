import type { NormalizedThread, PostNode } from '@/adapters/types';
import { filterCommentsDetailed } from './filter';
import { buildPrompt } from './prompt';
import { capRootPost, computeDroppedPercent, selectComments } from './select';
import {
  type ChatMessage,
  DEFAULT_TOKEN_BUDGET,
  type FilterOptions,
  type PrepareContextResult,
  type PromptOptions,
  type SelectionStats,
  type TokenBudget,
} from './types';

export interface PrepareContextOptions {
  filter?: FilterOptions;
  prompt?: PromptOptions;
  /** Model hint used for token counting (e.g. "gpt-4o-mini"). */
  modelHint?: string;
}

function trimSelectionToFit(
  thread: NormalizedThread,
  selected: PostNode[],
  budget: TokenBudget,
  options: PromptOptions,
  modelHint?: string,
): { selected: PostNode[]; messages: ChatMessage[]; trimmed: number } {
  let current = selected;
  let trimmed = 0;

  while (true) {
    try {
      const messages = buildPrompt(thread, current, {
        ...options,
        maxInput: budget.maxInput,
        modelHint,
      });
      return { selected: current, messages, trimmed };
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'PromptBudgetError' || current.length === 0) {
        throw error;
      }
      // The last comment in tree order is a leaf; dropping it keeps ancestors
      // intact for the remaining selection.
      current = current.slice(0, -1);
      trimmed += 1;
    }
  }
}

/**
 * Turn a normalized thread into a ready-to-send prompt.
 *
 * The stages are: filter noise → cap the original post → rank and select
 * comments within the token budget → serialize and build chat messages.
 */
export function prepareContext(
  thread: NormalizedThread,
  budget: TokenBudget = DEFAULT_TOKEN_BUDGET,
  options: PrepareContextOptions = {},
): PrepareContextResult {
  const modelHint = options.modelHint ?? options.prompt?.modelHint;
  const filtered = filterCommentsDetailed(thread.comments, options.filter);
  const capped = capRootPost(thread, budget, modelHint);
  const workingThread: NormalizedThread = { ...capped.thread, comments: filtered.comments };

  const selection = selectComments(workingThread, budget, modelHint);
  const promptOptions: PromptOptions = {
    ...options.prompt,
    sourceUrl: options.prompt?.sourceUrl ?? thread.source.url,
  };

  const fitted = trimSelectionToFit(
    workingThread,
    selection.comments,
    budget,
    promptOptions,
    modelHint,
  );

  const warnings = new Set<string>();
  if (capped.warning) {
    warnings.add(capped.warning);
  }
  for (const warning of filtered.warnings) {
    warnings.add(warning);
  }
  for (const warning of selection.warnings) {
    warnings.add(warning);
  }
  if (fitted.trimmed > 0) {
    warnings.add(
      `Trimmed ${fitted.trimmed} comment${fitted.trimmed === 1 ? '' : 's'} to fit the token budget.`,
    );
  }

  const stats: SelectionStats = {
    totalComments: thread.comments.length,
    filteredCount: filtered.filteredCount,
    selectedCount: fitted.selected.length,
    droppedPercent: computeDroppedPercent(filtered.comments, fitted.selected, modelHint),
  };

  return {
    messages: fitted.messages,
    warnings: [...warnings],
    stats,
    selected: fitted.selected,
    thread: workingThread,
  };
}

export * from './filter';
export * from './prompt';
export * from './select';
export * from './serialize';
export * from './tokens';
export * from './types';
