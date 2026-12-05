import type { NormalizedThread, PostNode } from '@/adapters/types';
import type { ChatMessage } from './types';

interface SerializedComment {
  id: string;
  parent: string;
  depth: number;
  author?: string;
  score?: number;
  by_op: boolean;
  text: string;
}

interface SerializedThread {
  thread: {
    title: string;
    body: string;
    community?: string;
    url: string;
  };
  comments: SerializedComment[];
}

/** Depth-first order over the selected subset, fallback to flattening order. */
function treeOrder(thread: NormalizedThread, selected: PostNode[]): PostNode[] {
  const selectedById = new Map(selected.map((node) => [node.id, node]));
  const childrenByParent = new Map<string, string[]>();

  for (const comment of thread.comments) {
    if (!comment.parentId) {
      continue;
    }
    const children = childrenByParent.get(comment.parentId) ?? [];
    children.push(comment.id);
    childrenByParent.set(comment.parentId, children);
  }

  const ordered: PostNode[] = [];
  const visited = new Set<string>();
  const stack = [...(childrenByParent.get(thread.root.id) ?? [])].reverse();

  while (stack.length > 0) {
    const id = stack.pop();
    if (!id || visited.has(id)) {
      continue;
    }
    visited.add(id);

    const node = selectedById.get(id);
    if (node) {
      ordered.push(node);
    }

    const children = childrenByParent.get(id) ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const childId = children[index];
      if (childId && !visited.has(childId)) {
        stack.push(childId);
      }
    }
  }

  // Defensive: keep any selected nodes that were disconnected from the root.
  for (const comment of selected) {
    if (!visited.has(comment.id)) {
      ordered.push(comment);
    }
  }

  return ordered;
}

/**
 * Serialize a thread and its selected comments into the JSON payload the LLM
 * sees. Author names are replaced with stable pseudonyms, and deleted
 * placeholders are omitted while their replies are re-attached to the nearest
 * serialized ancestor.
 */
export function serializeForPrompt(thread: NormalizedThread, selected: PostNode[]): string {
  const ordered = treeOrder(thread, selected);
  const byId = new Map<string, PostNode>();
  for (const comment of thread.comments) {
    byId.set(comment.id, comment);
  }

  const serializable = ordered.filter((comment) => !comment.isDeleted);
  const serializableIds = new Set(serializable.map((comment) => comment.id));

  const pseudonyms = new Map<string, string>();
  const pseudonymFor = (author: string | undefined): string | undefined => {
    if (!author) {
      return undefined;
    }
    const existing = pseudonyms.get(author);
    if (existing) {
      return existing;
    }
    const label = `commenter_${pseudonyms.size + 1}`;
    pseudonyms.set(author, label);
    return label;
  };

  const parentOf = (node: PostNode): string => {
    let parentId = node.parentId;
    const seen = new Set<string>([node.id]);

    while (parentId && parentId !== thread.root.id && !seen.has(parentId)) {
      if (serializableIds.has(parentId)) {
        return parentId;
      }
      seen.add(parentId);
      parentId = byId.get(parentId)?.parentId;
    }

    return 'root';
  };

  const comments: SerializedComment[] = serializable.map((comment) => {
    const author = pseudonymFor(comment.author);
    const serialized: SerializedComment = {
      id: comment.id,
      parent: parentOf(comment),
      depth: comment.depth,
      by_op: comment.isOP === true,
      text: comment.bodyMarkdown,
    };
    if (author) {
      serialized.author = author;
    }
    if (typeof comment.score === 'number' && Number.isFinite(comment.score)) {
      serialized.score = comment.score;
    }
    return serialized;
  });

  const payload: SerializedThread = {
    thread: {
      title: thread.source.title,
      body: thread.root.bodyMarkdown,
      community: thread.source.community,
      url: thread.source.url,
    },
    comments,
  };

  return JSON.stringify(payload);
}

/** Wrap a serialized thread in the system/user message pair. */
export function buildMessages(serialized: string, systemPrompt: string): ChatMessage[] {
  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: serialized },
  ];
}
