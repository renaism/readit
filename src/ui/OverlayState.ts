import type { GenerationUsage } from '@/lib/messaging';
import type { ThreadPreview } from '@/lib/preview';

/** Token usage shown in the overlay footer. */
export type UsageInfo = GenerationUsage;

/**
 * Overlay lifecycle. The states deliberately mirror the user-visible stages
 * from OVERVIEW §8.2 so the component can render one small switch.
 */
export type OverlayState =
  | { state: 'idle' }
  | { state: 'fetching' }
  | { state: 'selecting' }
  | { state: 'preview'; preview: ThreadPreview }
  | { state: 'generating'; accumulated: string }
  | { state: 'done'; markdown: string; usage?: UsageInfo }
  | { state: 'error'; code: string; message: string };

export type OverlayAction =
  | { type: 'idle' }
  | { type: 'fetching' }
  | { type: 'selecting' }
  | { type: 'preview'; preview: ThreadPreview }
  | { type: 'generating'; accumulated?: string }
  | { type: 'delta'; text: string }
  | { type: 'done'; markdown: string; usage?: UsageInfo }
  | { type: 'error'; code: string; message: string };

export const INITIAL_OVERLAY_STATE: OverlayState = { state: 'idle' };

/**
 * Small reducer for overlay transitions. It intentionally has no side effects
 * so it can be tested independently of React and the page.
 */
export function overlayReducer(state: OverlayState, action: OverlayAction): OverlayState {
  switch (action.type) {
    case 'idle':
      return state.state === 'idle' ? state : { state: 'idle' };
    case 'fetching':
      return { state: 'fetching' };
    case 'selecting':
      return { state: 'selecting' };
    case 'preview':
      return { state: 'preview', preview: action.preview };
    case 'generating': {
      const accumulated = action.accumulated ?? '';
      return { state: 'generating', accumulated };
    }
    case 'delta':
      return {
        state: 'generating',
        accumulated: state.state === 'generating' ? state.accumulated + action.text : action.text,
      };
    case 'done':
      return { state: 'done', markdown: action.markdown, usage: action.usage };
    case 'error':
      return { state: 'error', code: action.code, message: action.message };
    default:
      return state;
  }
}
