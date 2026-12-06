import { describe, expect, it } from 'vitest';
import {
  isAllowedExternalUrl,
  isOpenSettingsRequest,
  isOpenUrlRequest,
  OPEN_SETTINGS_MESSAGE,
  OPEN_URL_MESSAGE,
} from '@/lib/messaging';

describe('content-to-background messages', () => {
  it('recognizes the open-settings request', () => {
    expect(isOpenSettingsRequest({ type: OPEN_SETTINGS_MESSAGE })).toBe(true);
    expect(isOpenSettingsRequest({ type: OPEN_URL_MESSAGE, url: 'https://reddit.com' })).toBe(
      false,
    );
    expect(isOpenSettingsRequest(null)).toBe(false);
  });

  it('accepts only http(s) URLs in open-url requests', () => {
    expect(
      isOpenUrlRequest({
        type: OPEN_URL_MESSAGE,
        url: 'https://www.reddit.com/r/test/comments/a/',
      }),
    ).toBe(true);
    expect(isOpenUrlRequest({ type: OPEN_URL_MESSAGE, url: 'http://localhost:3000' })).toBe(true);

    expect(isOpenUrlRequest({ type: OPEN_URL_MESSAGE, url: 'javascript:alert(1)' })).toBe(false);
    expect(
      isOpenUrlRequest({ type: OPEN_URL_MESSAGE, url: 'moz-extension://abc/options.html' }),
    ).toBe(false);
    expect(isOpenUrlRequest({ type: OPEN_URL_MESSAGE, url: 'not a url' })).toBe(false);
    expect(isOpenUrlRequest({ type: OPEN_URL_MESSAGE, url: 42 })).toBe(false);
    expect(isOpenUrlRequest(null)).toBe(false);
  });

  it('rejects overlong URLs', () => {
    expect(isAllowedExternalUrl(`https://reddit.com/${'a'.repeat(2048)}`)).toBe(false);
  });
});
