import { useEffect, useRef } from 'react';
import { browser } from 'wxt/browser';
import styles from './Overlay.module.css';

export interface OverlayProps {
  onClose: () => void;
  /** Optional scaffold status, e.g. the detected adapter ID. */
  status?: string;
}

export function Overlay({ onClose, status }: OverlayProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop clicks are a convenience; Escape and the Close button are keyboard-accessible.
    <div id="readit-overlay" className={styles.backdrop} onClick={onClose} role="presentation">
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: this handler only stops backdrop-close propagation; all controls inside are keyboard-accessible. */}
      <div
        id="readit-panel"
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="readit-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className={styles.header}>
          <h1 id="readit-title" className={styles.title}>
            ReadIt
          </h1>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.button}
              onClick={() => {
                void browser.runtime.openOptionsPage();
              }}
            >
              Settings
            </button>
            <button
              id="readit-close"
              ref={closeButtonRef}
              type="button"
              className={styles.button}
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </header>
        <p className={styles.body}>ReadIt</p>
        {status ? <p className={styles.status}>{status}</p> : null}
      </div>
    </div>
  );
}
