import type { PostNode } from '@/adapters/types';
import { normalizedTextHash } from './hash';
import { DEFAULT_FILTER_OPTIONS, type FilterOptions, type FilterResult } from './types';

const MODERATOR_DISTINGUISHED = new Set(['mod', 'moderator', 'admin', 'administrator']);

function resolveOptions(options: FilterOptions): Required<FilterOptions> {
  return {
    excludeAuthors: options.excludeAuthors ?? DEFAULT_FILTER_OPTIONS.excludeAuthors,
    minLength: options.minLength ?? DEFAULT_FILTER_OPTIONS.minLength,
    dedupe: options.dedupe ?? DEFAULT_FILTER_OPTIONS.dedupe,
    removeCrowdControl: options.removeCrowdControl ?? DEFAULT_FILTER_OPTIONS.removeCrowdControl,
  };
}

function isModerator(node: PostNode): boolean {
  return node.distinguished ? MODERATOR_DISTINGUISHED.has(node.distinguished.toLowerCase()) : false;
}

/**
 * Filter low-value comments before ranking.
 *
 * Deleted comments are kept only when they still lead to live descendants, so
 * the reply tree stays connected. Removed parents are re-attached to their
 * nearest surviving ancestor.
 */
export function filterCommentsDetailed(
  comments: PostNode[],
  options: FilterOptions = {},
): FilterResult {
  const resolved = resolveOptions(options);
  const excludedAuthors = new Set(
    resolved.excludeAuthors.map((author) => author.trim().toLowerCase()).filter(Boolean),
  );

  const byId = new Map<string, PostNode>();
  const childIds = new Map<string, string[]>();
  for (const comment of comments) {
    byId.set(comment.id, comment);
    if (!comment.parentId) {
      continue;
    }
    const children = childIds.get(comment.parentId) ?? [];
    children.push(comment.id);
    childIds.set(comment.parentId, children);
  }

  // A deleted node is structural: keep it while it has a live descendant.
  const structuralDeleted = new Set<string>();
  for (let index = comments.length - 1; index >= 0; index -= 1) {
    const comment = comments[index];
    if (!comment?.isDeleted) {
      continue;
    }
    const children = childIds.get(comment.id) ?? [];
    const hasLiveChild = children.some((childId) => {
      const child = byId.get(childId);
      return child !== undefined && (!child.isDeleted || structuralDeleted.has(child.id));
    });
    if (hasLiveChild) {
      structuralDeleted.add(comment.id);
    }
  }

  const removed = new Set<string>();
  const seenHashes = new Set<string>();

  for (const comment of comments) {
    const author = comment.author?.trim().toLowerCase();
    if (author && excludedAuthors.has(author)) {
      removed.add(comment.id);
      continue;
    }

    if (resolved.removeCrowdControl && comment.collapsedBecauseCrowdControl) {
      removed.add(comment.id);
      continue;
    }

    if (comment.isDeleted) {
      if (!structuralDeleted.has(comment.id)) {
        removed.add(comment.id);
      }
      continue;
    }

    const body = comment.bodyMarkdown.trim();
    if (body.length === 0) {
      removed.add(comment.id);
      continue;
    }

    if (body.length < resolved.minLength && !comment.isOP && !isModerator(comment)) {
      removed.add(comment.id);
      continue;
    }

    if (resolved.dedupe) {
      const hash = normalizedTextHash(body);
      if (seenHashes.has(hash)) {
        removed.add(comment.id);
        continue;
      }
      seenHashes.add(hash);
    }
  }

  const kept = comments.filter((comment) => !removed.has(comment.id));
  const keptIds = new Set(kept.map((comment) => comment.id));

  // Clone surviving nodes so filtering never mutates the caller's thread.
  const cloned = new Map<string, PostNode>();
  for (const comment of kept) {
    cloned.set(comment.id, { ...comment });
  }

  for (const node of cloned.values()) {
    const originalParent = node.parentId;
    let parentId = originalParent;
    let depth = node.depth;

    while (parentId && byId.has(parentId) && !keptIds.has(parentId)) {
      parentId = byId.get(parentId)?.parentId;
    }

    if (parentId !== originalParent) {
      if (parentId && cloned.has(parentId)) {
        const parent = cloned.get(parentId) as PostNode;
        depth = parent.depth + 1;
      } else {
        // The nearest surviving ancestor is the thread root.
        depth = 1;
      }
      node.parentId = parentId;
      node.depth = depth;
    }
  }

  // Rebuild children arrays from the surviving parent links.
  for (const node of cloned.values()) {
    node.children = undefined;
  }
  for (const node of cloned.values()) {
    if (!node.parentId) {
      continue;
    }
    const parent = cloned.get(node.parentId);
    if (!parent) {
      continue;
    }
    parent.children ??= [];
    parent.children.push(node.id);
  }
  for (const node of cloned.values()) {
    if (node.children && node.children.length === 0) {
      node.children = undefined;
    }
  }

  const filtered = kept.map((comment) => cloned.get(comment.id) as PostNode);
  const warnings: string[] = [];
  const filteredCount = comments.length - filtered.length;
  if (comments.length > 0 && filteredCount / comments.length > 0.5) {
    const percent = Math.round((filteredCount / comments.length) * 100);
    warnings.push(
      `Filtered out ${percent}% of comments (${filteredCount} of ${comments.length}) as low-value or duplicate.`,
    );
  }

  return {
    comments: filtered,
    warnings,
    totalComments: comments.length,
    filteredCount,
  };
}

/** Filtering entry point matching the pipeline contract. */
export function filterComments(comments: PostNode[], options: FilterOptions = {}): PostNode[] {
  return filterCommentsDetailed(comments, options).comments;
}
