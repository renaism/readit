import { type FormEvent, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { deriveOrigin, requestProviderPermission, syncProviderPermission } from '@/lib/permissions';
import {
  DEFAULT_LLM_SETTINGS,
  hasStoredSettings,
  type LLMProvider,
  type LLMSettings,
  PROVIDER_PRESETS,
  readSettings,
  requiresApiKey,
  SETTINGS_STORAGE_WARNING,
  saveSettings,
} from '@/lib/storage';
import { testConnection } from '@/pipeline/llm/openai';
import './style.css';

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; message: string }
  | { kind: 'error'; message: string };

type TestState =
  | { kind: 'idle' }
  | { kind: 'testing' }
  | { kind: 'ok'; latency: number }
  | { kind: 'error'; message: string };

const PROVIDER_OPTIONS: Array<{ value: LLMProvider; label: string }> = [
  { value: 'openai', label: PROVIDER_PRESETS.openai.label },
  { value: 'openrouter', label: PROVIDER_PRESETS.openrouter.label },
  { value: 'ollama', label: PROVIDER_PRESETS.ollama.label },
  { value: 'custom', label: 'Custom OpenAI-compatible endpoint' },
];

function describeError(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Something went wrong.';
}

function validateSettings(settings: LLMSettings): string | null {
  if (!settings.model.trim()) {
    return 'Enter a model name.';
  }

  let baseUrl: URL;
  try {
    baseUrl = new URL(settings.baseUrl.trim());
  } catch {
    return 'Enter a valid provider base URL, for example https://api.openai.com/v1.';
  }
  if (baseUrl.protocol !== 'https:' && baseUrl.protocol !== 'http:') {
    return 'The provider base URL must use http:// or https://.';
  }

  if (requiresApiKey(settings) && !settings.apiKey.trim()) {
    return 'Enter an API key for this provider.';
  }

  if (!settings.autoSettings) {
    if (settings.maxInputTokens < 3_000) {
      return 'Max input tokens must be at least 3000.';
    }
    if (settings.maxOutputTokens < 1_000) {
      return 'Max output tokens must be at least 1000.';
    }
    if (settings.targetWordCount < 50) {
      return 'Target word count must be at least 50.';
    }
  }

  return null;
}

function OptionsApp() {
  const [settings, setSettings] = useState<LLMSettings | null>(null);
  const [firstSave, setFirstSave] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' });
  const [testState, setTestState] = useState<TestState>({ kind: 'idle' });

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const [loaded, existed] = await Promise.all([readSettings(), hasStoredSettings()]);
        if (cancelled) {
          return;
        }
        setSettings(loaded);
        setFirstSave(!existed);
      } catch (error) {
        if (!cancelled) {
          setSaveState({ kind: 'error', message: describeError(error) });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const update = <K extends keyof LLMSettings>(key: K, value: LLMSettings[K]) => {
    setSettings((previous) => (previous ? { ...previous, [key]: value } : previous));
    setSaveState({ kind: 'idle' });
    setTestState({ kind: 'idle' });
  };

  const handleProviderChange = (provider: LLMProvider) => {
    setSettings((previous) => {
      if (!previous) {
        return previous;
      }
      const preset = provider === 'custom' ? null : PROVIDER_PRESETS[provider];
      return {
        ...previous,
        provider,
        ...(preset ? { baseUrl: preset.baseUrl, model: preset.model } : {}),
      };
    });
    setSaveState({ kind: 'idle' });
    setTestState({ kind: 'idle' });
  };

  const handleTestConnection = async () => {
    if (!settings || testState.kind === 'testing') {
      return;
    }

    const validation = validateSettings(settings);
    if (validation) {
      setTestState({ kind: 'error', message: validation });
      return;
    }

    setTestState({ kind: 'testing' });

    const origin = deriveOrigin(settings.baseUrl);
    if (!origin) {
      setTestState({ kind: 'error', message: 'The provider base URL is invalid.' });
      return;
    }

    const permitted = await requestProviderPermission(origin);
    if (!permitted) {
      setTestState({
        kind: 'error',
        message: `ReadIt was not allowed to contact ${origin}.`,
      });
      return;
    }

    const result = await testConnection(settings);
    if (result.ok) {
      setTestState({ kind: 'ok', latency: result.latency });
    } else {
      setTestState({ kind: 'error', message: result.error ?? 'The connection test failed.' });
    }
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!settings || saveState.kind === 'saving') {
      return;
    }

    const validation = validateSettings(settings);
    if (validation) {
      setSaveState({ kind: 'error', message: validation });
      return;
    }

    if (!settings.consentGiven) {
      setSaveState({
        kind: 'error',
        message: 'Confirm that thread content will be sent to your LLM provider before saving.',
      });
      return;
    }

    if (firstSave && !window.confirm(SETTINGS_STORAGE_WARNING)) {
      return;
    }

    setSaveState({ kind: 'saving' });

    try {
      const previous = await readSettings();
      const permitted = await syncProviderPermission(previous.baseUrl, settings.baseUrl);
      if (!permitted) {
        setSaveState({
          kind: 'error',
          message: 'Host permission for the provider was denied, so settings were not saved.',
        });
        return;
      }

      const saved = await saveSettings(settings);
      setSettings(saved);
      setFirstSave(false);
      setSaveState({ kind: 'saved', message: 'Settings saved.' });
    } catch (error) {
      setSaveState({ kind: 'error', message: describeError(error) });
    }
  };

  const handleReset = () => {
    setSettings({ ...DEFAULT_LLM_SETTINGS });
    setSaveState({ kind: 'idle' });
    setTestState({ kind: 'idle' });
    setShowKey(false);
  };

  if (!settings) {
    return (
      <main className="page">
        <h1>ReadIt Settings</h1>
        {saveState.kind === 'error' ? (
          <p className="error" role="alert">
            {saveState.message}
          </p>
        ) : (
          <p className="muted">Loading settings…</p>
        )}
      </main>
    );
  }

  return (
    <main className="page">
      <h1>ReadIt Settings</h1>
      <p className="muted">
        Connect an OpenAI-compatible provider. Thread content is sent only to the provider you
        configure.
      </p>

      <form onSubmit={handleSave}>
        <section className="section">
          <h2>Provider</h2>

          <div className="field">
            <label className="label" htmlFor="provider">
              Provider preset
            </label>
            <select
              id="provider"
              className="input"
              value={settings.provider}
              onChange={(event) => handleProviderChange(event.target.value as LLMProvider)}
            >
              {PROVIDER_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label className="label" htmlFor="base-url">
              Base URL
            </label>
            <input
              id="base-url"
              className="input"
              type="url"
              value={settings.baseUrl}
              onChange={(event) => update('baseUrl', event.target.value)}
              placeholder="https://api.openai.com/v1"
              required
            />
            <p className="hint">The client appends /chat/completions to this URL.</p>
          </div>

          <div className="field">
            <label className="label" htmlFor="model">
              Model
            </label>
            <input
              id="model"
              className="input"
              type="text"
              value={settings.model}
              onChange={(event) => update('model', event.target.value)}
              placeholder="gpt-4o-mini"
              required
            />
            <p className="hint">Examples: gpt-4o-mini, openai/gpt-4o-mini, llama3.2.</p>
          </div>
        </section>

        <section className="section">
          <h2>API key</h2>

          <div className="field">
            <label className="label" htmlFor="api-key">
              API key
            </label>
            <div className="inline">
              <input
                id="api-key"
                className="input"
                type={showKey ? 'text' : 'password'}
                value={settings.apiKey}
                onChange={(event) => update('apiKey', event.target.value)}
                placeholder={settings.provider === 'ollama' ? 'Not required for Ollama' : 'sk-…'}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="secondary"
                onClick={() => setShowKey((visible) => !visible)}
              >
                {showKey ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          <fieldset className="field radio-group">
            <legend className="label">Storage</legend>
            <label className="radio">
              <input
                type="radio"
                name="apiKeyStorage"
                checked={settings.apiKeyStorage === 'local'}
                onChange={() => update('apiKeyStorage', 'local')}
              />
              Browser-local storage (persists across restarts)
            </label>
            <label className="radio">
              <input
                type="radio"
                name="apiKeyStorage"
                checked={settings.apiKeyStorage === 'session'}
                onChange={() => update('apiKeyStorage', 'session')}
              />
              Session only (cleared when the browser restarts)
            </label>
          </fieldset>

          <p className="warning">{SETTINGS_STORAGE_WARNING}</p>
        </section>

        <section className="section">
          <h2>Article settings</h2>

          <label className="checkbox">
            <input
              type="checkbox"
              checked={settings.autoSettings}
              onChange={(event) => update('autoSettings', event.target.checked)}
            />
            Auto-configure article length and token budgets
          </label>
          {settings.autoSettings ? (
            <p className="hint">
              ReadIt automatically chooses the target length, input budget, and output limit based
              on the parsed thread. The manual values below are ignored while Auto is on.
            </p>
          ) : null}

          <div className="grid">
            <div className="field">
              <label className="label" htmlFor="temperature">
                Temperature: {settings.temperature.toFixed(2)}
              </label>
              <input
                id="temperature"
                className="range"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={settings.temperature}
                onChange={(event) => update('temperature', Number(event.target.value))}
              />
              <p className="hint">
                Controls randomness. Lower values are more focused and predictable; higher values
                produce more varied, creative output.
              </p>
            </div>

            <div className="field">
              <label className="label" htmlFor="max-input">
                Max input tokens
              </label>
              <input
                id="max-input"
                className="input"
                type="number"
                min="3000"
                max="2000000"
                step="1000"
                value={settings.maxInputTokens}
                disabled={settings.autoSettings}
                onChange={(event) => update('maxInputTokens', Number(event.target.value))}
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="max-output">
                Max output tokens
              </label>
              <input
                id="max-output"
                className="input"
                type="number"
                min="1000"
                max="200000"
                step="1000"
                value={settings.maxOutputTokens}
                disabled={settings.autoSettings}
                onChange={(event) => update('maxOutputTokens', Number(event.target.value))}
              />
            </div>

            <div className="field">
              <label className="label" htmlFor="target-words">
                Target word count
              </label>
              <input
                id="target-words"
                className="input"
                type="number"
                min="50"
                max="20000"
                step="50"
                value={settings.targetWordCount}
                disabled={settings.autoSettings}
                onChange={(event) => update('targetWordCount', Number(event.target.value))}
              />
            </div>
          </div>

          <label className="checkbox">
            <input
              type="checkbox"
              checked={settings.includeSourceLinks}
              onChange={(event) => update('includeSourceLinks', event.target.checked)}
            />
            Include the source thread link in the article
          </label>
        </section>

        <section className="section">
          <h2>Consent</h2>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={settings.consentGiven}
              onChange={(event) => update('consentGiven', event.target.checked)}
            />
            I understand that thread content will be sent to my configured LLM provider.
          </label>
        </section>

        <div className="actions">
          <button type="submit" className="primary" disabled={saveState.kind === 'saving'}>
            {saveState.kind === 'saving' ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={handleTestConnection}
            disabled={testState.kind === 'testing'}
          >
            {testState.kind === 'testing' ? (
              <>
                <span className="spinner" aria-hidden="true" /> Testing…
              </>
            ) : (
              'Test connection'
            )}
          </button>
          <button type="button" className="secondary" onClick={handleReset}>
            Reset to defaults
          </button>
        </div>

        <div className="status" aria-live="polite">
          {saveState.kind === 'saved' ? <p className="success">{saveState.message}</p> : null}
          {saveState.kind === 'error' ? (
            <p className="error" role="alert">
              {saveState.message}
            </p>
          ) : null}
          {testState.kind === 'ok' ? (
            <p className="success">✓ Connected in {testState.latency} ms.</p>
          ) : null}
          {testState.kind === 'error' ? (
            <p className="error" role="alert">
              ✗ {testState.message}
            </p>
          ) : null}
        </div>
      </form>
    </main>
  );
}

const container = document.getElementById('root');

if (!container) {
  throw new Error('Options root element not found');
}

createRoot(container).render(<OptionsApp />);
