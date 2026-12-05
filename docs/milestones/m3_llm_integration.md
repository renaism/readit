# M3 — LLM Integration

> Build the provider abstraction, the OpenAI-compatible streaming client, API key storage, permission flow, and test-connection UI. Wire the background entrypoint to accept generation requests from the content script and stream deltas back.

## 1. SSE parser

- [ ] `src/pipeline/llm/sse.ts`:
  - [ ] `parseSSE(response: Response): AsyncIterable<SSEChunk>`:
    - Read `response.body` as a `ReadableStream<Uint8Array>`.
    - Decode bytes to UTF-8, line-by-line (handle chunk boundaries mid-line).
    - Accumulate `data:` lines, yield parsed JSON when a double-newline is found.
    - Handle `data: [DONE]` sentinel — stop iteration without error.
    - Handle `: ` comment lines (SSE spec) — silently skip.
    - Handle malformed JSON gracefully — emit an error delta and continue.
  - [ ] `parseChatChunk(chunk: SSEChunk): { delta: string | null, finishReason: string | null, usage: object | null }`:
    - OpenAI chat.completions format: `choices[0].delta.content`, `choices[0].finish_reason`, `usage`.
    - Handle multiple choices gracefully (pick first).
    - Handle tool-call delta fields (ignore for MVP, but don't crash).
  - [ ] Unit tests:
    - Mock SSE stream with standard `data: {...}\n\n` chunks.
    - Mock `[DONE]` chunk.
    - Mock chunk boundary in the middle of a JSON token.
    - Assert deltas are yielded in order.

## 2. OpenAI-compatible streaming client

- [ ] `src/pipeline/llm/openai.ts`:
  - [ ] `OpenAIClient implements LLMClient`:
    - `constructor(config: { baseUrl, apiKey, model })` — store, redact key in logs.
    - `async *stream(messages, options)`:
      - Build request body:
        ```ts
        {
          model: options.model || this.model,
          messages,
          temperature: options.temperature ?? 0.4,
          max_tokens: options.maxTokens ?? 4000,
          stream: true,
          stream_options: { include_usage: true },  // OpenAI-specific
        }
        ```
      - `POST` to `{baseUrl}/chat/completions` with:
        - `Authorization: Bearer {apiKey}`
        - `Content-Type: application/json`
        - `Accept: text/event-stream`
      - Pass `signal` from options as `fetch`'s `signal`.
      - Pipe response through `parseSSE` and `parseChatChunk`.
      - Yield `LLMDelta { content: string | null, finishReason: string | null, usage?: { promptTokens, completionTokens, totalTokens } }`.
      - Handle non-streaming responses (some providers return JSON on error) — detect `Content-Type` and throw typed error.
  - [ ] Error mapping:
    - `401` → `AuthError` (invalid API key).
    - `402` / `429` → `RateLimitError`.
    - `400` → `BadRequestError` (context length exceeded).
    - `500+` → `ProviderError`.
    - Network error → `ConnectionError`.
  - [ ] `LLMClient` interface in `src/pipeline/llm/client.ts`:
    ```ts
    export interface LLMDelta {
      content: string | null;
      finishReason: "stop" | "length" | "error" | null;
      usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
    }

    export interface LLMClient {
      stream(
        messages: ChatMessage[],
        options: { model?: string; temperature: number; maxTokens: number; signal: AbortSignal }
      ): AsyncIterable<LLMDelta>;
    }
    ```

## 3. Provider configuration and storage

- [ ] `src/lib/storage.ts`:
  - [ ] `readSettings(): Promise<LLMSettings>` — reads from `browser.storage.local` key `"readit.settings"`.
    ```ts
    interface LLMSettings {
      provider: "openai" | "openrouter" | "ollama" | "custom";
      baseUrl: string;
      model: string;
      apiKey: string;           // stored, but never logged
      apiKeyStorage: "local" | "session";
      maxInputTokens: number;   // default 14000
      temperature: number;       // default 0.4
      maxOutputTokens: number;   // default 4000
      targetWordCount: number;   // default 1200
      includeSourceLinks: boolean; // default true
      style: "explainer";       // only one for MVP
      consentGiven: boolean;    // first-run consent
    }
    ```
  - [ ] `saveSettings(settings: LLMSettings): Promise<void>`.
  - [ ] `migrateSettings()` — handle future shape changes.
  - [ ] If `apiKeyStorage === "session"`, use `browser.storage.session` instead.
  - [ ] Clear API key from memory after use in background.
  - [ ] Warn user on first save: "This key lets ReadIt call the LLM on your behalf. It is stored in browser extension storage, which is not encrypted at rest."

## 4. Host permission flow

- [ ] `src/lib/permissions.ts`:
  - [ ] `requestProviderPermission(origin: string): Promise<boolean>`:
    - `origin` is the origin derived from `baseUrl` (e.g. `https://api.openai.com`).
    - Call `browser.permissions.request({ origins: [`${origin}/*`] })`.
    - Return `true` if granted, `false` if denied.
    - Handle permission already granted (resolve immediately).
    - Handle unsupported browser (Firefox MV3 permissions model) — log a warning.
  - [ ] Call this during settings save: if the stored `baseUrl` origin changed, revoke old and request new.
  - [ ] Pre-declare known provider origins in the manifest:
    - `https://api.openai.com/*`
    - `https://openrouter.ai/*` → actually `https://openrouter.ai/api/*`
    - `http://localhost:*`

## 5. Background entrypoint — generation handler

- [ ] Update `src/entrypoints/background.ts`:
  - [ ] Listen for messages from the content script (via `browser.runtime.onMessage`):
    ```ts
    type BackgroundRequest = {
      type: "generate";
      requestId: string;
      thread: NormalizedThread;
      settings: LLMSettings;   // from content (public fields only)
    };

    type BackgroundResponse =
      | { type: "delta"; requestId: string; text: string }
      | { type: "done"; requestId: string; usage?: { promptTokens: number; completionTokens: number } }
      | { type: "error"; requestId: string; code: string; message: string };
    ```
  - [ ] Message validation: verify `requestId` is a string, `thread` shape matches `NormalizedThread`.
  - [ ] On `"generate"`:
    - Create `AbortController` (keyed by `requestId`).
    - Read full `LLMSettings` from `browser.storage.local` (the background has access, content doesn't need to send API key).
    - If `settings.consentGiven !== true`, respond with `{ type: "error", code: "CONSENT_REQUIRED" }`.
    - If no API key configured, respond with `{ type: "error", code: "NO_API_KEY" }`.
    - Call `pipeline.prepareContext(thread, budget)`.
    - Create `OpenAIClient(config)`.
    - Iterate over `client.stream(messages, options)`:
      - Forward every `LLMDelta.content` as `{ type: "delta", requestId, text }`.
      - On finish: send `{ type: "done", requestId, usage }`.
      - On error: send `{ type: "error", requestId, code, message }`.
      - On abort (port disconnect or signal): cancel fetch via `AbortController`.
  - [ ] Listen for `"cancel"` message from content script:
    - `{ type: "cancel"; requestId: string }` → call `abortController.abort()`.

## 6. Test connection

- [ ] In `src/pipeline/llm/openai.ts`:
  - [ ] `testConnection(settings: LLMSettings): Promise<{ ok: boolean; latency: number; error?: string }>`:
    - Send a minimal request: `model: settings.model`, `messages: [{ role: "user", content: "Hi" }]`, `max_tokens: 5`, `stream: false`.
    - Measure round-trip time.
    - Parse response for `choices[0].finish_reason`.
    - On success: return `{ ok: true, latency }`.
    - On any error: catch, return `{ ok: false, error: string }` with a human-readable message (not the raw stack trace).
  - [ ] No streaming needed — a single non-streamed request is simpler for testing.
  - [ ] Ensure timeout (10s) is applied so it doesn't hang.

## 7. Settings page — LLM configuration UI

- [ ] Update `src/entrypoints/options/main.tsx`:
  - [ ] Provider selector: OpenAI / OpenRouter / Ollama / Custom (radio or dropdown).
    - Each preset fills in `baseUrl` and optionally `model`.
    - OpenAI → `https://api.openai.com/v1`.
    - OpenRouter → `https://openrouter.ai/api/v1`.
    - Ollama → `http://localhost:11434/v1`.
    - Custom → user enters both `baseUrl` and `model` in text inputs.
  - [ ] API key input: password field with show/hide toggle.
  - [ ] API key storage: radio between "local storage" (persistent) and "session only" (cleared on browser restart).
  - [ ] Model name text input (freeform: `gpt-4o`, `claude-3-opus`, `deepseek-chat`, etc.).
  - [ ] Model parameters:
    - Temperature: range slider 0–1, step 0.05.
    - Max input tokens: number input, default 14000.
    - Max output tokens: number input, default 4000.
    - Target word count: number input, default 1200.
  - [ ] Toggle: "Include source link in article" (default on).
  - [ ] "Test Connection" button:
    - Calls `testConnection` via `browser.runtime.sendMessage` (or directly if in same context).
    - Shows spinner, then green checkmark or red error.
  - [ ] "Consent" checkbox: "I understand that thread content will be sent to my configured LLM provider."
  - [ ] Save button with validation.
  - [ ] "Reset to defaults" button.

## 8. Integration test: settings → background → LLM

- [ ] Create a mock SSE server for tests (Vitest):
  - [ ] `tests/llm-server.test.ts`:
    - Use Vitest's `http` module or a lightweight mock server to simulate an OpenAI-compatible endpoint.
    - Mock streaming response with known chunks.
    - Assert `OpenAIClient.stream()` yields deltas in order.
    - Assert `testConnection` returns `{ ok: true }`.
    - Assert error responses map correctly.
    - Assert cancellation via `AbortSignal` stops iteration.
    - Assert no API key is leaked in logs or error messages.

## Deliverables

- SSE parser with unit tests.
- `OpenAIClient` streaming implementation.
- LLM settings storage (local/session).
- Permission request flow.
- Background entrypoint that processes `generate` messages and streams deltas back.
- Test connection button on the settings page.
- Integration test against a mock SSE server.

## Dependencies to install

| Package | Purpose |
|---|---|
| _(none)_ | SSE parsing and fetch are built into the browser / WXT's `browser.fetch` |