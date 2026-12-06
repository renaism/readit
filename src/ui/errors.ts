export interface OverlayErrorInfo {
  /** Friendly, user-facing explanation. */
  message: string;
  /** Optional technical detail from the provider or fetch layer. */
  detail?: string;
  /** Where the primary action should take the user. */
  action: 'retry' | 'settings';
}

const FRIENDLY_MESSAGES: Record<string, string> = {
  NO_API_KEY: 'Configure an API key in settings to start.',
  CONSENT_REQUIRED: "Please confirm that you've read the privacy note in settings.",
  AUTH_ERROR: 'The API key was rejected by the provider.',
  RATE_LIMITED: 'Rate limited. Waiting and retrying…',
  CONTEXT_TOO_LONG:
    'The thread is too long for the selected model. Try a model with a larger context window or reduce max input tokens.',
  PROVIDER_ERROR: 'The LLM provider returned an error. Check your settings and try again.',
  BAD_REQUEST: 'The provider rejected the request.',
  NETWORK_ERROR: 'Could not reach the provider. Check your internet connection.',
  INVALID_SETTINGS: 'The provider settings are incomplete. Check them and try again.',
  CANCELLED: 'Generation was cancelled.',
  FETCH_ERROR: 'Could not fetch this thread from Reddit. Try again in a moment.',
  PREVIEW_ERROR: 'Could not prepare this thread. Try again in a moment.',
};

const SETTINGS_CODES = new Set([
  'NO_API_KEY',
  'CONSENT_REQUIRED',
  'AUTH_ERROR',
  'CONTEXT_TOO_LONG',
  'INVALID_SETTINGS',
]);

function isRedditFetchError(error: unknown): error is { message: string } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'RedditFetchError' &&
    'message' in error &&
    typeof (error as { message?: unknown }).message === 'string'
  );
}

export function errorMessageForCode(code: string): string {
  return FRIENDLY_MESSAGES[code] ?? 'Something went wrong while generating the article.';
}

/**
 * Turn a background error code plus provider detail into display strings.
 *
 * The provider detail is kept separate so the friendly message stays readable
 * while the exact error (which is useful for debugging settings) is still
 * available below it.
 */
export function describeOverlayError(code: string, detail?: string): OverlayErrorInfo {
  const friendly = errorMessageForCode(code);
  const trimmed = detail?.trim();
  return {
    message: friendly,
    detail: trimmed && trimmed !== friendly ? trimmed : undefined,
    action: SETTINGS_CODES.has(code) ? 'settings' : 'retry',
  };
}

/** Extract a code/message pair from an unknown fetch or generation error. */
export function generationErrorFromUnknown(error: unknown): { code: string; message: string } {
  if (isRedditFetchError(error)) {
    return { code: 'FETCH_ERROR', message: error.message };
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    return {
      code: (error as { code: string }).code,
      message:
        'message' in error && typeof (error as { message?: unknown }).message === 'string'
          ? (error as { message: string }).message
          : '',
    };
  }

  if (error instanceof Error && error.message) {
    return { code: 'FETCH_ERROR', message: error.message };
  }

  return { code: 'FETCH_ERROR', message: '' };
}
