import { beforeEach, describe, expect, it, vi } from 'vitest';

const storageMock = vi.hoisted(() => {
  const local = new Map<string, unknown>();
  const session = new Map<string, unknown>();

  const createArea = (map: Map<string, unknown>) => ({
    get: vi.fn(async (key: string) => (map.has(key) ? { [key]: map.get(key) } : {})),
    set: vi.fn(async (items: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(items)) {
        map.set(key, value);
      }
    }),
    remove: vi.fn(async (key: string) => {
      map.delete(key);
    }),
    clear: vi.fn(async () => {
      map.clear();
    }),
  });

  return {
    local,
    session,
    localArea: createArea(local),
    sessionArea: createArea(session),
  };
});

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: storageMock.localArea,
      session: storageMock.sessionArea,
    },
  },
}));

import {
  DEFAULT_LLM_SETTINGS,
  forgetApiKey,
  hasStoredSettings,
  migrateSettings,
  publicSettings,
  readSettings,
  requiresApiKey,
  SESSION_API_KEY,
  SETTINGS_STORAGE_KEY,
  saveSettings,
} from '@/lib/storage';

describe('settings storage', () => {
  beforeEach(() => {
    storageMock.local.clear();
    storageMock.session.clear();
    vi.clearAllMocks();
  });

  it('returns defaults when nothing is stored', async () => {
    await expect(readSettings()).resolves.toEqual(DEFAULT_LLM_SETTINGS);
    await expect(hasStoredSettings()).resolves.toBe(false);
  });

  it('migrates and clamps a partial legacy shape', () => {
    const migrated = migrateSettings({
      provider: 'custom',
      apiKey: '  secret  ',
      maxInputTokens: 10,
      temperature: 5,
      unknownFutureField: true,
    });

    expect(migrated.provider).toBe('custom');
    expect(migrated.apiKey).toBe('secret');
    expect(migrated.maxInputTokens).toBe(1_000);
    expect(migrated.temperature).toBe(1);
    expect(migrated.style).toBe('explainer');
    expect(migrated.autoSettings).toBe(true);
    expect(migrated.consentGiven).toBe(false);
  });

  it('preserves an explicit Auto off preference', () => {
    expect(migrateSettings({ autoSettings: false }).autoSettings).toBe(false);
  });

  it('aligns stored max output tokens to the 1000-token step', () => {
    expect(migrateSettings({ maxOutputTokens: 4001 }).maxOutputTokens).toBe(4_000);
  });

  it('round-trips local API-key storage', async () => {
    const saved = await saveSettings({
      ...DEFAULT_LLM_SETTINGS,
      apiKey: 'local-secret',
      apiKeyStorage: 'local',
    });

    expect(saved.apiKey).toBe('local-secret');
    expect(storageMock.local.get(SETTINGS_STORAGE_KEY)).toMatchObject({
      apiKey: 'local-secret',
    });
    expect(storageMock.session.has(SESSION_API_KEY)).toBe(false);

    await expect(readSettings()).resolves.toMatchObject({ apiKey: 'local-secret' });
    await expect(hasStoredSettings()).resolves.toBe(true);
  });

  it('keeps a session-only key out of local storage', async () => {
    await saveSettings({
      ...DEFAULT_LLM_SETTINGS,
      apiKey: 'session-secret',
      apiKeyStorage: 'session',
    });

    expect(storageMock.local.get(SETTINGS_STORAGE_KEY)).toMatchObject({ apiKey: '' });
    expect(storageMock.session.get(SESSION_API_KEY)).toBe('session-secret');

    await expect(readSettings()).resolves.toMatchObject({
      apiKey: 'session-secret',
      apiKeyStorage: 'session',
    });
  });

  it('removes a session key when switching back to local storage', async () => {
    await saveSettings({
      ...DEFAULT_LLM_SETTINGS,
      apiKey: 'session-secret',
      apiKeyStorage: 'session',
    });
    await saveSettings({
      ...DEFAULT_LLM_SETTINGS,
      apiKey: 'local-secret',
      apiKeyStorage: 'local',
    });

    expect(storageMock.session.has(SESSION_API_KEY)).toBe(false);
    await expect(readSettings()).resolves.toMatchObject({ apiKey: 'local-secret' });
  });
});

describe('requiresApiKey', () => {
  it('does not require a key for Ollama or localhost', () => {
    expect(requiresApiKey({ provider: 'ollama', baseUrl: 'https://api.openai.com/v1' })).toBe(
      false,
    );
    expect(requiresApiKey({ provider: 'custom', baseUrl: 'http://localhost:1234/v1' })).toBe(false);
    expect(requiresApiKey({ provider: 'custom', baseUrl: 'http://127.0.0.1:1234/v1' })).toBe(false);
  });

  it('requires a key for remote providers', () => {
    expect(requiresApiKey({ provider: 'openai', baseUrl: 'https://api.openai.com/v1' })).toBe(true);
    expect(requiresApiKey({ provider: 'custom', baseUrl: 'not a url' })).toBe(true);
  });

  it('forgetApiKey returns a copy without the secret', () => {
    const original = { ...DEFAULT_LLM_SETTINGS, apiKey: 'secret' };
    const copy = forgetApiKey(original);

    expect(copy.apiKey).toBe('');
    expect(original.apiKey).toBe('secret');
  });

  it('publicSettings strips the key and reports readiness', () => {
    const remote = publicSettings({
      ...DEFAULT_LLM_SETTINGS,
      apiKey: 'secret',
      consentGiven: true,
    });
    expect(remote).not.toHaveProperty('apiKey');
    expect(remote.hasApiKey).toBe(true);

    const missing = publicSettings({ ...DEFAULT_LLM_SETTINGS, apiKey: '' });
    expect(missing.hasApiKey).toBe(false);

    const local = publicSettings({
      ...DEFAULT_LLM_SETTINGS,
      provider: 'ollama',
      baseUrl: 'http://localhost:11434/v1',
      apiKey: '',
    });
    expect(local.hasApiKey).toBe(true);
  });
});
