import { describe, expect, it } from 'vitest';
import { INITIAL_OVERLAY_STATE, type OverlayState, overlayReducer } from '@/ui/OverlayState';

describe('overlayReducer', () => {
  it('moves through the fetch/select/generate lifecycle', () => {
    let state: OverlayState = INITIAL_OVERLAY_STATE;

    state = overlayReducer(state, { type: 'fetching' });
    expect(state).toEqual({ state: 'fetching' });

    state = overlayReducer(state, { type: 'selecting' });
    expect(state).toEqual({ state: 'selecting' });

    const preview = {
      totalComments: 10,
      includedComments: 6,
      promptTokens: 1200,
      sourceWords: 900,
      warnings: [],
    };
    state = overlayReducer(state, { type: 'preview', preview });
    expect(state).toEqual({ state: 'preview', preview });

    state = overlayReducer(state, { type: 'generating' });
    state = overlayReducer(state, { type: 'delta', text: 'Hello' });
    state = overlayReducer(state, { type: 'delta', text: ' world' });
    expect(state).toEqual({ state: 'generating', accumulated: 'Hello world' });

    state = overlayReducer(state, {
      type: 'done',
      markdown: 'Hello world',
      usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 },
    });
    expect(state).toEqual({
      state: 'done',
      markdown: 'Hello world',
      usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 },
    });
  });

  it('starts a stream from any state when the first delta arrives', () => {
    const state = overlayReducer({ state: 'selecting' }, { type: 'delta', text: '# Article' });

    expect(state).toEqual({ state: 'generating', accumulated: '# Article' });
  });

  it('records errors and can reset to idle', () => {
    const errored = overlayReducer(INITIAL_OVERLAY_STATE, {
      type: 'error',
      code: 'AUTH_ERROR',
      message: 'bad key',
    });

    expect(errored).toEqual({ state: 'error', code: 'AUTH_ERROR', message: 'bad key' });
    expect(overlayReducer(errored, { type: 'idle' })).toEqual({ state: 'idle' });
  });
});
