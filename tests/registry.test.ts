import { describe, expect, it } from 'vitest';
import { AdapterRegistry } from '@/adapters/registry';
import type { NormalizedThread, SiteAdapter } from '@/adapters/types';

const emptyThread: NormalizedThread = {
  source: {
    site: 'example',
    url: 'https://example.com/thread/1',
    title: 'Example',
  },
  root: {
    id: 'root',
    depth: 0,
    bodyMarkdown: '',
  },
  comments: [],
};

function createAdapter(id = 'example'): SiteAdapter {
  return {
    id,
    matches: (url) => url.hostname === 'example.com',
    getThreadKey: (url) => url.pathname,
    fetchThread: async () => ({}),
    normalize: () => emptyThread,
  };
}

describe('AdapterRegistry', () => {
  it('detects a matching adapter', () => {
    const registry = new AdapterRegistry();
    const adapter = createAdapter();
    registry.register(adapter);

    expect(registry.detect(new URL('https://example.com/thread/1'))).toBe(adapter);
    expect(registry.detect(new URL('https://other.com/thread/1'))).toBeNull();
  });

  it('looks adapters up by id', () => {
    const registry = new AdapterRegistry();
    const adapter = createAdapter('example');
    registry.register(adapter);

    expect(registry.get('example')).toBe(adapter);
    expect(registry.get('missing')).toBeUndefined();
    expect(registry.list()).toEqual([adapter]);
    expect(registry.size).toBe(1);
  });

  it('rejects duplicate ids', () => {
    const registry = new AdapterRegistry();
    registry.register(createAdapter('example'));

    expect(() => registry.register(createAdapter('example'))).toThrow(/already registered/);
  });
});
