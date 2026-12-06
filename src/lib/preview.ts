import type { NormalizedThread } from '@/adapters/types';
import { countTokens, prepareContext } from '@/pipeline';
import { countWords, resolveSettingsForThread } from './auto-settings';
import { budgetFromSettings, promptOptionsFromSettings } from './generation';
import type { LLMSettings } from './storage';

export { countWords } from './auto-settings';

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

/**
 * Prepare the prompt exactly as generation will, but stop before any provider
 * request. No API key is read or used here.
 */
export function buildThreadPreview(thread: NormalizedThread, settings: LLMSettings): ThreadPreview {
  const effectiveSettings = resolveSettingsForThread(thread, settings);
  const prepared = prepareContext(
    thread,
    budgetFromSettings(effectiveSettings),
    promptOptionsFromSettings(effectiveSettings),
  );

  let promptTokens = 0;
  for (const message of prepared.messages) {
    promptTokens += countTokens(message.content, effectiveSettings.model);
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
