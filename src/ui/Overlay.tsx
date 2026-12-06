import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { NormalizedThread } from '@/adapters/types';
import type { PublicLLMSettings } from '@/lib/messaging';
import type { ThreadPreview } from '@/lib/preview';
import { formatUsage } from '@/lib/pricing';
import { requiresApiKey } from '@/lib/storage';
import { resolveTheme, type ThemePreference } from '@/lib/theme';
import type { SelectionStats } from '@/pipeline/types';
import { Article } from './Article';
import { describeOverlayError } from './errors';
import styles from './Overlay.module.css';
import type { OverlayState } from './OverlayState';

export type SetupReason = 'consent' | 'no-key';

export interface OverlayProps {
  state: OverlayState;
  thread?: NormalizedThread;
  settings?: PublicLLMSettings | null;
  /** When set, show the first-run/setup card instead of the article flow. */
  setupReason?: SetupReason | null;
  /** Optional selection stats sent by the background while preparing the prompt. */
  selectionStats?: SelectionStats;
  theme: ThemePreference;
  onClose: () => void;
  onToggleTheme: () => void;
  onRegenerate: () => void;
  onRetry: () => void;
  onOpenSettings: () => void;
  onOpenSource: () => void;
  onConfirmGenerate: () => void;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableElements(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (element) =>
      element.tabIndex >= 0 &&
      (element.getClientRects().length > 0 || element === document.activeElement),
  );
}

function copyWithExecCommand(text: string): boolean {
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.append(textarea);
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    textarea.remove();
    previous?.focus();
  }
  return copied;
}

function Spinner() {
  return <span className={styles.spinner} aria-hidden="true" />;
}

function StatusPanel({
  title,
  detail,
  progress,
}: {
  title: string;
  detail?: string;
  progress?: { value: number; label: string } | null;
}) {
  return (
    <section className={styles.statusPanel} aria-live="polite">
      <div className={styles.statusTitle}>
        <Spinner />
        <span>{title}</span>
      </div>
      {detail ? <p className={styles.statusDetail}>{detail}</p> : null}
      <div
        className={styles.progressTrack}
        role="progressbar"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress?.value}
        aria-valuetext={progress?.label}
      >
        <span
          className={progress ? styles.progressFill : styles.progressIndeterminate}
          style={progress ? { width: `${progress.value}%` } : undefined}
        />
      </div>
    </section>
  );
}

function SetupCard({
  reason,
  onOpenSettings,
  onDismiss,
}: {
  reason: SetupReason;
  onOpenSettings: () => void;
  onDismiss: () => void;
}) {
  const body =
    reason === 'consent'
      ? "I'll turn this thread into an article using an AI model. Thread content will be sent to the LLM provider you configure. Configure a provider and API key in Settings, then consent to continue."
      : 'No API key configured. Open settings to add one. Local providers such as Ollama do not need a key, but they must be selected in Settings.';

  return (
    <section className={styles.setupCard} aria-labelledby="readit-setup-title">
      <span className={styles.setupIcon} aria-hidden="true">
        ✦
      </span>
      <h2 id="readit-setup-title" className={styles.setupTitle}>
        {reason === 'consent' ? 'Welcome to ReadIt' : 'One more step'}
      </h2>
      <p className={styles.setupBody}>{body}</p>
      <div className={styles.setupActions}>
        <button type="button" className={styles.primaryButton} onClick={onOpenSettings}>
          Open Settings
        </button>
        <button type="button" className={styles.secondaryButton} onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </section>
  );
}

function PreviewCard({ preview, onGenerate }: { preview: ThreadPreview; onGenerate: () => void }) {
  const metrics = [
    { label: 'Comments read', value: preview.totalComments },
    { label: 'Included comments', value: preview.includedComments },
    { label: 'Input tokens', value: preview.promptTokens },
    { label: 'Source words', value: preview.sourceWords },
  ];

  return (
    <section className={styles.previewCard} aria-labelledby="readit-preview-title">
      <span className={styles.setupIcon} aria-hidden="true">
        ✦
      </span>
      <h2 id="readit-preview-title" className={styles.setupTitle}>
        Ready to generate
      </h2>
      <p className={styles.setupBody}>
        Nothing has been sent to the model yet. Review what will be included, then confirm.
      </p>

      <dl className={styles.previewStats}>
        {metrics.map((metric) => (
          <div key={metric.label} className={styles.previewStat}>
            <dt className={styles.previewStatLabel}>{metric.label}</dt>
            <dd className={styles.previewStatValue}>{metric.value.toLocaleString()}</dd>
          </div>
        ))}
      </dl>

      {preview.warnings.length > 0 ? (
        <ul className={styles.previewWarnings}>
          {preview.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}

      <button type="button" className={styles.primaryButton} onClick={onGenerate}>
        Generate article
      </button>
    </section>
  );
}

function ErrorPanel({
  code,
  message,
  onRetry,
  onOpenSettings,
}: {
  code: string;
  message: string;
  onRetry: () => void;
  onOpenSettings: () => void;
}) {
  const info = describeOverlayError(code, message);

  return (
    <section className={styles.errorPanel} role="alert">
      <span className={styles.errorIcon} aria-hidden="true">
        !
      </span>
      <p className={styles.errorMessage}>{info.message}</p>
      {info.detail ? <p className={styles.errorDetail}>{info.detail}</p> : null}
      <button
        type="button"
        className={styles.primaryButton}
        onClick={info.action === 'settings' ? onOpenSettings : onRetry}
      >
        {info.action === 'settings' ? 'Check settings' : 'Retry'}
      </button>
    </section>
  );
}

export function Overlay({
  state,
  thread,
  settings,
  setupReason = null,
  selectionStats,
  theme,
  onClose,
  onToggleTheme,
  onRegenerate,
  onRetry,
  onOpenSettings,
  onOpenSource,
  onConfirmGenerate,
}: OverlayProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const copyTimerRef = useRef<number | undefined>(undefined);
  const [copied, setCopied] = useState(false);

  const effectiveTheme = resolveTheme(theme);
  const community = thread?.source.community ?? thread?.source.site ?? 'this thread';
  const model = settings?.model ?? '';
  const markdown =
    state.state === 'generating' ? state.accumulated : state.state === 'done' ? state.markdown : '';
  const canCopy = markdown.trim().length > 0;
  const canRegenerate =
    Boolean(thread) &&
    (state.state === 'selecting' ||
      state.state === 'generating' ||
      state.state === 'done' ||
      state.state === 'error');
  const canOpenSource = Boolean(thread?.source.url);

  // Esc closes from anywhere, even if focus escaped the dialog.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  // Scroll lock + focus management.
  useEffect(() => {
    const previousActive =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const openHref = location.href;
    const bodyOverflow = document.body.style.overflow;
    const documentOverflow = document.documentElement.style.overflow;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;

    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    return () => {
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = documentOverflow;
      // SPA navigation reuses the same document but a different page; do not
      // drag the new page back to the previous thread's scroll position/focus.
      if (location.href === openHref) {
        window.scrollTo(scrollX, scrollY);
        if (previousActive?.isConnected) {
          previousActive.focus();
        }
      }
    };
  }, []);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== undefined) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const handleFocusTrap = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !panelRef.current) {
      return;
    }

    const elements = focusableElements(panelRef.current);
    if (elements.length === 0) {
      event.preventDefault();
      return;
    }

    const first = elements[0];
    const last = elements[elements.length - 1];
    if (!first || !last) {
      return;
    }

    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !panelRef.current.contains(active)) {
        event.preventDefault();
        last.focus();
      }
      return;
    }

    if (active === last || !panelRef.current.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }, []);

  const handleCopy = useCallback(async () => {
    if (!canCopy) {
      return;
    }

    try {
      await navigator.clipboard.writeText(markdown);
    } catch {
      if (!copyWithExecCommand(markdown)) {
        return;
      }
    }

    setCopied(true);
    if (copyTimerRef.current !== undefined) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = undefined;
    }, 2000);
  }, [canCopy, markdown]);

  const handleRegenerate = useCallback(() => {
    if (
      (state.state === 'generating' || state.state === 'selecting') &&
      !window.confirm('Stop generation and start over?')
    ) {
      return;
    }
    onRegenerate();
  }, [onRegenerate, state.state]);

  const handleOpenSource = useCallback(() => {
    if (thread?.source.url) {
      onOpenSource();
    }
  }, [onOpenSource, thread]);

  const selectionProgress = useMemo(() => {
    if (!selectionStats || selectionStats.totalComments <= 0) {
      return null;
    }
    const total = selectionStats.totalComments;
    const selected = selectionStats.selectedCount;
    return {
      value: Math.min(100, Math.max(0, Math.round((selected / total) * 100))),
      label: `${selected} of ${total} comments selected`,
    };
  }, [selectionStats]);

  const renderState = () => {
    if (setupReason) {
      return <SetupCard reason={setupReason} onOpenSettings={onOpenSettings} onDismiss={onClose} />;
    }

    switch (state.state) {
      case 'fetching':
        return <StatusPanel title="Fetching thread from Reddit…" detail={thread?.source.title} />;
      case 'selecting': {
        const total = selectionStats?.totalComments ?? thread?.comments.length ?? 0;
        return (
          <StatusPanel
            title={total > 0 ? `Reading ${total} comments…` : 'Reading comments…'}
            detail={
              selectionStats
                ? `Selected ${selectionStats.selectedCount} of ${selectionStats.totalComments} comments for the prompt.`
                : undefined
            }
            progress={selectionProgress}
          />
        );
      }
      case 'preview':
        return <PreviewCard preview={state.preview} onGenerate={onConfirmGenerate} />;
      case 'generating':
        return (
          <p className={styles.generatingLabel} aria-live="polite">
            Writing article…
          </p>
        );
      case 'error':
        return (
          <ErrorPanel
            code={state.code}
            message={state.message}
            onRetry={onRetry}
            onOpenSettings={onOpenSettings}
          />
        );
      case 'done':
        return null;
      default:
        return <StatusPanel title="Preparing this thread…" detail={thread?.source.title} />;
    }
  };

  const renderArticle = () => {
    if (setupReason) {
      return null;
    }
    if (state.state === 'generating') {
      return <Article markdown={state.accumulated} streaming />;
    }
    if (state.state === 'done') {
      return <Article markdown={state.markdown} streaming={false} />;
    }
    return null;
  };

  const usage =
    state.state === 'done' && state.usage && model
      ? formatUsage(model, state.usage, {
          local: settings ? !requiresApiKey(settings) : false,
        })
      : '';

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: clicking the scrim is a pointer-only convenience; Escape and the Close button are keyboard-accessible.
    <div
      id="readit-backdrop"
      className={styles.backdrop}
      data-theme={theme}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      role="presentation"
    >
      <div id="readit-scrim" className={styles.scrim} aria-hidden="true" />
      <div
        id="readit-panel"
        ref={panelRef}
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label="ReadIt article"
        onKeyDown={handleFocusTrap}
        onClick={(event) => event.stopPropagation()}
      >
        <header id="readit-header" className={styles.header}>
          <div className={styles.sourceGroup}>
            {thread?.source.url ? (
              <a
                id="readit-source"
                className={styles.sourceLink}
                href={thread.source.url}
                target="_blank"
                rel="noopener noreferrer"
                tabIndex={-1}
              >
                {community}
              </a>
            ) : (
              <span id="readit-source" className={styles.sourceLink}>
                {community}
              </span>
            )}
            {model ? (
              <span id="readit-model-badge" className={styles.modelBadge} title="Configured model">
                via {model}
              </span>
            ) : null}
          </div>

          <div id="readit-actions" className={styles.actions}>
            <button
              id="readit-close"
              ref={closeButtonRef}
              type="button"
              className={styles.iconButton}
              onClick={onClose}
              aria-label="Close"
              title="Close"
            >
              ×
            </button>
            <button
              id="readit-settings"
              type="button"
              className={styles.iconButton}
              onClick={onOpenSettings}
              aria-label="Settings"
              title="Settings"
            >
              ⚙
            </button>
            <button
              id="readit-copy"
              type="button"
              className={styles.iconButton}
              onClick={() => void handleCopy()}
              disabled={!canCopy}
              aria-label="Copy Markdown"
              title="Copy Markdown"
            >
              ⧉
            </button>
            <button
              id="readit-theme"
              type="button"
              className={styles.iconButton}
              onClick={onToggleTheme}
              aria-label={
                effectiveTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
              }
              title={effectiveTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {effectiveTheme === 'dark' ? '☀' : '☾'}
            </button>
            <span className={styles.copyStatus} role="status" aria-live="polite">
              {copied ? 'Copied!' : ''}
            </span>
          </div>
        </header>

        <main
          id="readit-content"
          className={styles.content}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the article body is one stop in the required focus order.
          tabIndex={0}
          aria-label="Article body"
        >
          <div id="readit-state">{renderState()}</div>
          <div id="readit-article">{renderArticle()}</div>
        </main>

        {setupReason ? null : (
          <footer id="readit-footer" className={styles.footer}>
            <div className={styles.footerActions}>
              <button
                id="readit-regenerate"
                type="button"
                className={styles.secondaryButton}
                onClick={handleRegenerate}
                disabled={!canRegenerate}
              >
                ↻ Regenerate
              </button>
              <button
                id="readit-open-source"
                type="button"
                className={styles.secondaryButton}
                onClick={handleOpenSource}
                disabled={!canOpenSource}
              >
                ↗ Open source
              </button>
            </div>
            <span id="readit-usage" className={styles.usage}>
              {usage}
            </span>
          </footer>
        )}
      </div>
    </div>
  );
}
