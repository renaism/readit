const TOAST_ID = 'readit-toast';
const TOAST_DURATION_MS = 3000;

let host: HTMLDivElement | undefined;
let pill: HTMLSpanElement | undefined;
let hideTimer: number | undefined;

function createToast(): { host: HTMLDivElement; pill: HTMLSpanElement } {
  const element = document.createElement('div');
  element.id = TOAST_ID;

  const shadow = element.attachShadow({ mode: 'closed' });

  const wrapper = document.createElement('div');
  Object.assign(wrapper.style, {
    position: 'fixed',
    insetInline: '0',
    bottom: '1.5rem',
    zIndex: '2147483647',
    display: 'flex',
    justifyContent: 'center',
    pointerEvents: 'none',
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  });

  const message = document.createElement('span');
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');
  Object.assign(message.style, {
    padding: '0.55rem 0.9rem',
    color: '#f9fafb',
    background: '#111827',
    borderRadius: '999px',
    boxShadow: '0 8px 24px rgb(15 23 42 / 28%)',
    fontSize: '0.875rem',
    lineHeight: '1.4',
  });

  wrapper.append(message);
  shadow.append(wrapper);
  document.documentElement.append(element);

  return { host: element, pill: message };
}

/**
 * Minimal isolated notification for cases where the overlay isn't available
 * (M0: unsupported pages). Uses a closed shadow root so page CSS can't hide it.
 */
export function showToast(message: string): void {
  if (!host?.isConnected) {
    const created = createToast();
    host = created.host;
    pill = created.pill;
  }

  if (pill) {
    pill.textContent = message;
  }

  if (hideTimer !== undefined) {
    window.clearTimeout(hideTimer);
  }
  hideTimer = window.setTimeout(() => {
    host?.remove();
    host = undefined;
    pill = undefined;
    hideTimer = undefined;
  }, TOAST_DURATION_MS);
}
