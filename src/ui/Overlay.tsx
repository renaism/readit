import { useEffect, useRef } from 'react';
import { browser } from 'wxt/browser';
import type { NormalizedThread } from '@/adapters/types';
import styles from './Overlay.module.css';

export interface OverlayProps {
  onClose: () => void;
  /** Progress message shown while the thread is being fetched or parsed. */
  status?: string;
  /** Normalized thread, shown as a confirmation once parsing succeeds. */
  thread?: NormalizedThread;
  /** Human-readable fetch/parse error. */
  error?: string;
  onContinue?: () => void;
}

export function Overlay({ onClose, status, thread, error, onContinue }: OverlayProps) {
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

  const community = thread?.source.community ?? thread?.source.site ?? 'this thread';
  const commentCount = thread?.comments.length ?? 0;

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

        {thread ? (
          <section className={styles.summary} aria-live="polite">
            <p className={styles.body}>
              ReadIt — parsed {commentCount} comment{commentCount === 1 ? '' : 's'} from {community}
            </p>
            <p className={styles.threadTitle}>{thread.source.title}</p>
            {thread.warnings && thread.warnings.length > 0 ? (
              <ul className={styles.warnings}>
                {thread.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
            {onContinue ? (
              <div className={styles.actions}>
                <button type="button" className={styles.primaryButton} onClick={onContinue}>
                  Continue
                </button>
              </div>
            ) : null}
          </section>
        ) : (
          <p className={styles.body}>ReadIt</p>
        )}

        {!thread && !error && status ? (
          <p className={styles.status} aria-live="polite">
            {status}
          </p>
        ) : null}
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
