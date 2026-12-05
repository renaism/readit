import { describe, expect, it } from 'vitest';
import { describeOverlayError, generationErrorFromUnknown } from '@/ui/errors';

describe('describeOverlayError', () => {
  it('maps known codes to friendly messages and actions', () => {
    expect(describeOverlayError('NO_API_KEY')).toMatchObject({
      message: 'Configure an API key in settings to start.',
      action: 'settings',
    });
    expect(describeOverlayError('CONTEXT_TOO_LONG')).toMatchObject({
      action: 'settings',
    });
    expect(describeOverlayError('NETWORK_ERROR')).toMatchObject({
      message: 'Could not reach the provider. Check your internet connection.',
      action: 'retry',
    });
  });

  it('keeps provider detail when it adds information', () => {
    const info = describeOverlayError('AUTH_ERROR', 'Incorrect API key provided.');

    expect(info.message).toBe('The API key was rejected by the provider.');
    expect(info.detail).toBe('Incorrect API key provided.');
    expect(info.action).toBe('settings');
  });

  it('does not repeat the friendly message as detail', () => {
    const message = 'The API key was rejected by the provider.';
    expect(describeOverlayError('AUTH_ERROR', message).detail).toBeUndefined();
  });
});

describe('generationErrorFromUnknown', () => {
  it('turns a Reddit fetch failure into FETCH_ERROR before reading its code', () => {
    const error = Object.assign(new Error('Reddit is rate-limiting requests (429).'), {
      name: 'RedditFetchError',
      code: 'rate_limited',
    });

    expect(generationErrorFromUnknown(error)).toEqual({
      code: 'FETCH_ERROR',
      message: 'Reddit is rate-limiting requests (429).',
    });
  });

  it('preserves background/provider codes', () => {
    const error = Object.assign(new Error('bad key'), { code: 'AUTH_ERROR' });
    expect(generationErrorFromUnknown(error)).toEqual({
      code: 'AUTH_ERROR',
      message: 'bad key',
    });
  });

  it('falls back to FETCH_ERROR for unknown errors', () => {
    expect(generationErrorFromUnknown(new Error('boom'))).toEqual({
      code: 'FETCH_ERROR',
      message: 'boom',
    });
    expect(generationErrorFromUnknown(null)).toEqual({ code: 'FETCH_ERROR', message: '' });
  });
});
