import { redditAdapter } from './reddit';
import type { SiteAdapter } from './types';

/**
 * Small registry of supported sites. Adapters are registered once at startup;
 * detection is a linear scan over a handful of matchers.
 */
export class AdapterRegistry {
  readonly #adapters = new Map<string, SiteAdapter>();

  register<TRaw>(adapter: SiteAdapter<TRaw>): this {
    if (this.#adapters.has(adapter.id)) {
      throw new Error(`Adapter "${adapter.id}" is already registered`);
    }
    this.#adapters.set(adapter.id, adapter);
    return this;
  }

  detect(url: URL): SiteAdapter | null {
    for (const adapter of this.#adapters.values()) {
      if (adapter.matches(url)) {
        return adapter;
      }
    }
    return null;
  }

  get(key: string): SiteAdapter | undefined {
    return this.#adapters.get(key);
  }

  list(): SiteAdapter[] {
    return [...this.#adapters.values()];
  }

  get size(): number {
    return this.#adapters.size;
  }
}

/** Alias matching the milestone's `Registry` contract. */
export { AdapterRegistry as Registry };

/** The application-wide registry, pre-populated with every supported site. */
export const registry = new AdapterRegistry().register(redditAdapter);

export function detectAdapter(url: URL): SiteAdapter | null {
  return registry.detect(url);
}
