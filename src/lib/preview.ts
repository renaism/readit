import type { NormalizedThread } from '@/adapters/types';
import { countTokens, prepareContext } from '@/pipeline';
import { budgetFromSettings, promptOptionsFromSettings } from './generation';
import type { LLMSettings } from './storage';

/** Summary shown before the user confirms sending the thread to the LLM. */
export interface ThreadPreview {
  /** Comments returned by the adapter before filtering. */
  totalComments: number;
  /** Comments that will actually be serialized into the prompt. */
  includedComments: number;
  /** Full prompt input size: system prompt + serialized thread. */
  promptTokens: number;
  /** Words in the OP plus the included comments. */
  sourceWords: number;
  warnings: string[];
}

/** Count whitespace-separated words in Markdown/plain text. */
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
}

/**
 * Prepare the prompt exactly as generation will, but stop before any provider
 * request. No API key is read or used here.
 */
export function buildThreadPreview(thread: NormalizedThread, settings: LLMSettings): ThreadPreview {
  const prepared = prepareContext(
    thread,
    budgetFromSettings(settings),
    promptOptionsFromSettings(settings),
  );

  let promptTokens = 0;
  for (const message of prepared.messages) {
    promptTokens += countTokens(message.content, settings.model);
  }

  const sourceText = [
    prepared.thread.root.bodyMarkdown,
    ...prepared.selected.map((comment) => comment.bodyMarkdown),
  ].join('\n\n');

  return {
    totalComments: prepared.stats.totalComments,
    includedComments: prepared.stats.selectedCount,
    promptTokens,
    sourceWords: countWords(sourceText),
    warnings: prepared.warnings,
  };
}
