import { browser } from 'wxt/browser';
import type { PublicLLMSettings } from './messaging';

/** Local-storage key for everything except a session-only API key. */
export const SETTINGS_STORAGE_KEY = 'readit.settings';
/** Session-storage key used when the user picks "session only". */
export const SESSION_API_KEY = 'readit.apiKey';

export const SETTINGS_STORAGE_WARNING =
  'This key lets ReadIt call the LLM on your behalf. It is stored in browser extension storage, which is not encrypted at rest.';

export type LLMProvider = 'openai' | 'openrouter' | 'ollama' | 'custom';
export type ApiKeyStorage = 'local' | 'session';

export interface LLMSettings {
  provider: LLMProvider;
  baseUrl: string;
  model: string;
  /** Stored, but never logged. */
  apiKey: string;
  apiKeyStorage: ApiKeyStorage;
  maxInputTokens: number;
  temperature: number;
  maxOutputTokens: number;
  targetWordCount: number;
  /** Automatically derive length and token budgets from the parsed thread. */
  autoSettings: boolean;
  includeSourceLinks: boolean;
  style: 'explainer';
  /** First-run consent for sending thread content to a third party. */
  consentGiven: boolean;
}

interface ProviderPreset {
  label: string;
  baseUrl: string;
  model: string;
}

export const PROVIDER_PRESETS: Record<Exclude<LLMProvider, 'custom'>, ProviderPreset> = {
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
  },
  ollama: {
    label: 'Ollama (local)',
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.2',
  },
};

export const DEFAULT_LLM_SETTINGS: LLMSettings = {
  provider: 'openai',
  baseUrl: PROVIDER_PRESETS.openai.baseUrl,
  model: PROVIDER_PRESETS.openai.model,
  apiKey: '',
  apiKeyStorage: 'local',
  maxInputTokens: 14_000,
  temperature: 0.4,
  maxOutputTokens: 4_000,
  targetWordCount: 1_200,
  autoSettings: true,
  includeSourceLinks: true,
  style: 'explainer',
  consentGiven: false,
};

const PROVIDERS: readonly LLMProvider[] = ['openai', 'openrouter', 'ollama', 'custom'];
const API_KEY_STORAGES: readonly ApiKeyStorage[] = ['local', 'session'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

function numberValue(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  step?: number,
): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  const clamped = Math.min(Math.max(parsed, min), max);
  if (step) {
    return Math.round(clamped / step) * step;
  }
  return clamped;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function isProvider(value: unknown): value is LLMProvider {
  return typeof value === 'string' && PROVIDERS.includes(value as LLMProvider);
}

function isApiKeyStorage(value: unknown): value is ApiKeyStorage {
  return typeof value === 'string' && API_KEY_STORAGES.includes(value as ApiKeyStorage);
}

function presetFor(provider: LLMProvider): ProviderPreset {
  return provider === 'custom' ? PROVIDER_PRESETS.openai : PROVIDER_PRESETS[provider];
}

/**
 * Coerce a stored value into the current settings shape.
 *
 * This is intentionally tolerant: unknown/missing fields fall back to defaults
 * so old installs keep working after a schema change.
 */
export function migrateSettings(raw: unknown): LLMSettings {
  if (!isRecord(raw)) {
    return { ...DEFAULT_LLM_SETTINGS };
  }

  const provider = isProvider(raw.provider) ? raw.provider : DEFAULT_LLM_SETTINGS.provider;
  const preset = presetFor(provider);

  return {
    provider,
    baseUrl: stringValue(raw.baseUrl, preset.baseUrl),
    model: stringValue(raw.model, preset.model),
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
    apiKeyStorage: isApiKeyStorage(raw.apiKeyStorage)
      ? raw.apiKeyStorage
      : DEFAULT_LLM_SETTINGS.apiKeyStorage,
    maxInputTokens: numberValue(
      raw.maxInputTokens,
      DEFAULT_LLM_SETTINGS.maxInputTokens,
      1_000,
      2_000_000,
    ),
    temperature: numberValue(raw.temperature, DEFAULT_LLM_SETTINGS.temperature, 0, 1, 0.05),
    maxOutputTokens: numberValue(
      raw.maxOutputTokens,
      DEFAULT_LLM_SETTINGS.maxOutputTokens,
      1_000,
      200_000,
      1_000,
    ),
    targetWordCount: numberValue(
      raw.targetWordCount,
      DEFAULT_LLM_SETTINGS.targetWordCount,
      50,
      20_000,
    ),
    autoSettings: booleanValue(raw.autoSettings, DEFAULT_LLM_SETTINGS.autoSettings),
    includeSourceLinks: booleanValue(
      raw.includeSourceLinks,
      DEFAULT_LLM_SETTINGS.includeSourceLinks,
    ),
    style: 'explainer',
    consentGiven: booleanValue(raw.consentGiven, DEFAULT_LLM_SETTINGS.consentGiven),
  };
}

function sessionStorage(): typeof browser.storage.session | undefined {
  try {
    return browser.storage.session;
  } catch {
    return undefined;
  }
}

async function readSessionApiKey(): Promise<string | undefined> {
  const session = sessionStorage();
  if (!session) {
    return undefined;
  }
  try {
    const result = await session.get(SESSION_API_KEY);
    const value = result[SESSION_API_KEY];
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Read settings, overlaying a session-only API key when configured. */
export async function readSettings(): Promise<LLMSettings> {
  const stored = await browser.storage.local.get(SETTINGS_STORAGE_KEY);
  const settings = migrateSettings(stored[SETTINGS_STORAGE_KEY]);

  if (settings.apiKeyStorage === 'session') {
    const sessionKey = await readSessionApiKey();
    if (sessionKey !== undefined) {
      settings.apiKey = sessionKey;
    }
  }

  return settings;
}

/** Persist settings, keeping the key out of disk when session-only is selected. */
export async function saveSettings(input: LLMSettings): Promise<LLMSettings> {
  const settings = migrateSettings(input);
  const stored =
    settings.apiKeyStorage === 'session' ? { ...settings, apiKey: '' } : { ...settings };

  await browser.storage.local.set({ [SETTINGS_STORAGE_KEY]: stored });

  const session = sessionStorage();
  if (settings.apiKeyStorage === 'session') {
    if (!session) {
      throw new Error('Session storage is unavailable in this browser.');
    }
    if (settings.apiKey) {
      await session.set({ [SESSION_API_KEY]: settings.apiKey });
    } else {
      await session.remove(SESSION_API_KEY);
    }
  } else if (session) {
    try {
      await session.remove(SESSION_API_KEY);
    } catch {
      // A missing session area or key is not an error.
    }
  }

  return settings;
}

/** Whether the user has ever saved settings. Used for the first-save warning. */
export async function hasStoredSettings(): Promise<boolean> {
  const stored = await browser.storage.local.get(SETTINGS_STORAGE_KEY);
  return stored[SETTINGS_STORAGE_KEY] !== undefined;
}

/** Remove any session-only key (e.g. a "forget key" action). */
export async function clearSessionApiKey(): Promise<void> {
  const session = sessionStorage();
  if (session) {
    await session.remove(SESSION_API_KEY);
  }
}

/** Return a copy with the key blanked. Call after constructing a provider client. */
export function forgetApiKey(settings: LLMSettings): LLMSettings {
  return { ...settings, apiKey: '' };
}

/**
 * Strip the secret before sending settings to a content script. `hasApiKey`
 * treats keyless local providers (Ollama, LM Studio) as ready to use.
 */
export function publicSettings(settings: LLMSettings): PublicLLMSettings {
  const { apiKey, ...rest } = settings;
  return {
    ...rest,
    hasApiKey: !requiresApiKey(settings) || apiKey.trim().length > 0,
  };
}

/**
 * Whether the selected provider needs an API key. Local providers (Ollama,
 * LM Studio, and localhost custom endpoints) can run without one.
 */
export function requiresApiKey(settings: Pick<LLMSettings, 'provider' | 'baseUrl'>): boolean {
  if (settings.provider === 'ollama') {
    return false;
  }

  try {
    const host = new URL(settings.baseUrl).hostname.toLowerCase();
    return !(
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.localhost')
    );
  } catch {
    return true;
  }
}
