import type { NormalizedThread, PostNode } from '@/adapters/types';
import { countComments, countTokens, truncateToTokens } from './tokens';
import { DEFAULT_TOKEN_BUDGET, type SelectionResult, type TokenBudget } from './types';

/** Approximate serialization cost of one comment object. */
const COMMENT_OVERHEAD_TOKENS = 25;
/** Fraction of comment tokens that may be dropped before warning. */
const DROP_WARNING_RATIO = 0.4;
const ROOT_TRUNCATION_SUFFIX = '\n\n[original post truncated]';

export interface RootCapResult {
  thread: NormalizedThread;
  warning?: string;
  rootTokens: number;
}

/**
 * Cap an over-long original post to the guaranteed baseline budget.
 * Returns a shallow copy so the caller's normalized thread is left untouched.
 */
export function capRootPost(
  thread: NormalizedThread,
  budget: TokenBudget = DEFAULT_TOKEN_BUDGET,
  modelHint?: string,
): RootCapResult {
  const rootTokens = countTokens(thread.root.bodyMarkdown, modelHint);
  const limit = Math.min(budget.baseline, Math.max(0, budget.maxInput - budget.headroom));
  if (rootTokens <= limit) {
    return { thread, rootTokens };
  }

  const suffixTokens = countTokens(ROOT_TRUNCATION_SUFFIX, modelHint);
  const body = truncateToTokens(
    thread.root.bodyMarkdown,
    Math.max(0, limit - suffixTokens),
    modelHint,
  );
  const cappedRoot: PostNode = {
    ...thread.root,
    bodyMarkdown: body.length > 0 ? `${body}${ROOT_TRUNCATION_SUFFIX}` : '',
  };

  return {
    thread: { ...thread, root: cappedRoot },
    warning: `The original post exceeds the ${limit}-token limit and was truncated.`,
    rootTokens: countTokens(cappedRoot.bodyMarkdown, modelHint),
  };
}

function selectionScore(node: PostNode, tokenCost: number): number {
  const absoluteScore = node.score ?? 0;
  const opBonus = node.isOP ? 15 : 0;
  const distinguishedBonus = node.distinguished ? 10 : 0;
  const depthPenalty = node.depth * 0.3;
  const lengthBonus = Math.min(Math.max(tokenCost / 200, 0), 5);
  return (
    Math.log(1 + Math.max(absoluteScore, 0)) +
    opBonus +
    distinguishedBonus -
    depthPenalty +
    lengthBonus
  );
}

function ancestorIds(node: PostNode, byId: Map<string, PostNode>, rootId: string): string[] {
  const ancestors: string[] = [];
  const seen = new Set<string>([node.id]);
  let parentId = node.parentId;

  while (parentId && parentId !== rootId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) {
      break;
    }
    ancestors.push(parent.id);
    parentId = parent.parentId;
  }

  return ancestors;
}

function percentDropped(totalTokens: number, selectedTokens: number): number {
  if (totalTokens <= 0) {
    return 0;
  }
  return Math.max(0, ((totalTokens - selectedTokens) / totalTokens) * 100);
}

/**
 * Rank comments and greedily fill the token budget, always pulling in missing
 * ancestors so selected replies keep their conversational context.
 *
 * Selected comments are returned in tree (depth-first) order.
 */
export function selectComments(
  thread: NormalizedThread,
  budget: TokenBudget = DEFAULT_TOKEN_BUDGET,
  modelHint?: string,
): SelectionResult {
  const warnings: string[] = [];
  const rawRootTokens = countTokens(thread.root.bodyMarkdown, modelHint);
  const effectiveRootTokens = Math.min(rawRootTokens, budget.baseline);

  if (rawRootTokens > budget.baseline) {
    warnings.push(
      `The original post exceeds the ${budget.baseline}-token baseline and was truncated.`,
    );
  }

  const remaining = Math.max(0, budget.maxInput - effectiveRootTokens - budget.headroom);
  if (remaining === 0 && thread.comments.length > 0) {
    warnings.push(
      'No comment budget remains after reserving the original post and output headroom.',
    );
  }

  const byId = new Map<string, PostNode>();
  for (const comment of thread.comments) {
    byId.set(comment.id, comment);
  }

  const candidates = thread.comments
    .map((node, index) => {
      const bodyTokens = countTokens(node.bodyMarkdown, modelHint);
      return {
        node,
        index,
        bodyTokens,
        cost: bodyTokens + COMMENT_OVERHEAD_TOKENS,
        score: selectionScore(node, bodyTokens),
      };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const selectedIds = new Set<string>();
  let accumulated = 0;

  for (const candidate of candidates) {
    if (selectedIds.has(candidate.node.id)) {
      continue;
    }

    const missingAncestors = ancestorIds(candidate.node, byId, thread.root.id).filter(
      (id) => !selectedIds.has(id),
    );
    let cost = candidate.cost;
    for (const id of missingAncestors) {
      const ancestor = byId.get(id);
      if (ancestor) {
        cost += countTokens(ancestor.bodyMarkdown, modelHint) + COMMENT_OVERHEAD_TOKENS;
      }
    }

    if (accumulated + cost > remaining) {
      continue;
    }

    for (const id of missingAncestors) {
      selectedIds.add(id);
    }
    selectedIds.add(candidate.node.id);
    accumulated += cost;
  }

  const selected = thread.comments.filter((comment) => selectedIds.has(comment.id));

  const totalCommentTokens = countComments(thread.comments, modelHint);
  const selectedCommentTokens = countComments(selected, modelHint);
  const dropped = percentDropped(totalCommentTokens, selectedCommentTokens);
  if (dropped > DROP_WARNING_RATIO * 100) {
    warnings.push(
      `The token budget drops about ${Math.round(dropped)}% of the discussion; lower-ranked replies were omitted.`,
    );
  }

  return { comments: selected, warnings };
}

/** Percentage of comment tokens omitted by a selection. */
export function computeDroppedPercent(
  comments: PostNode[],
  selected: PostNode[],
  modelHint?: string,
): number {
  return percentDropped(countComments(comments, modelHint), countComments(selected, modelHint));
}
