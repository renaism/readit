import { browser } from 'wxt/browser';

/** Extract a URL origin from a base URL. Returns `null` for invalid input. */
export function deriveOrigin(baseUrl: string): string | null {
  try {
    return new URL(baseUrl.trim()).origin;
  } catch {
    return null;
  }
}

/** Build the origin pattern used by `browser.permissions`. */
export function permissionPatternForOrigin(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/*`;
}

/**
 * Ask for host permission for a provider origin.
 *
 * Known providers are pre-declared in the manifest, so this resolves
 * immediately for them. Custom endpoints show the browser's permission prompt.
 * Returns `true` when the extension may contact the origin.
 */
export async function requestProviderPermission(origin: string): Promise<boolean> {
  const permissions = browser.permissions;
  const pattern = permissionPatternForOrigin(origin);

  if (!permissions?.contains || !permissions?.request) {
    // Older/limited permission models cannot request host permissions at
    // runtime. Declared manifest permissions still apply, so do not block.
    console.warn('[ReadIt] Runtime host permissions are unavailable in this browser.');
    return true;
  }

  try {
    if (await permissions.contains({ origins: [pattern] })) {
      return true;
    }
    return await permissions.request({ origins: [pattern] });
  } catch (error) {
    console.warn('[ReadIt] Could not request provider permission', error);
    return false;
  }
}

/** Best-effort removal of a previously granted optional origin. */
export async function revokeProviderPermission(origin: string): Promise<void> {
  const permissions = browser.permissions;
  if (!permissions?.remove) {
    return;
  }

  try {
    await permissions.remove({ origins: [permissionPatternForOrigin(origin)] });
  } catch {
    // Required manifest permissions cannot be removed; ignore that case.
  }
}

/**
 * Keep host permissions in sync when the provider base URL changes. The old
 * origin is revoked (when it was optional) and the new origin requested.
 */
export async function syncProviderPermission(
  previousBaseUrl: string | undefined,
  nextBaseUrl: string,
): Promise<boolean> {
  const nextOrigin = deriveOrigin(nextBaseUrl);
  if (!nextOrigin) {
    return false;
  }

  const previousOrigin = previousBaseUrl ? deriveOrigin(previousBaseUrl) : null;
  if (previousOrigin && previousOrigin !== nextOrigin) {
    await revokeProviderPermission(previousOrigin);
  }

  return requestProviderPermission(nextOrigin);
}
