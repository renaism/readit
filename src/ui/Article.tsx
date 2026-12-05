import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import styles from './Overlay.module.css';

export interface ArticleProps {
  markdown: string;
  /** When true, re-rendering is throttled and a blinking cursor is shown. */
  streaming: boolean;
}

/**
 * Only these tags may reach the DOM. Raw HTML is not enabled in react-markdown,
 * so scripts/iframes cannot survive even before sanitization.
 */
const SANITIZE_SCHEMA = {
  ...defaultSchema,
  clobberPrefix: 'readit-',
  tagNames: [
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'p',
    'ul',
    'ol',
    'li',
    'a',
    'code',
    'pre',
    'blockquote',
    'hr',
    'br',
    'em',
    'strong',
    'del',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
    'img',
  ],
  attributes: {
    a: ['href', 'title'],
    // Deliberately no `src`: external images are not loaded by default.
    img: ['alt', 'title', 'width', 'height'],
    th: ['align'],
    td: ['align'],
    code: [],
    pre: [],
    '*': [],
  },
  protocols: {
    href: ['http', 'https', 'mailto'],
    src: [],
  },
} satisfies typeof defaultSchema;

const STREAM_THROTTLE_MS = 200;
const STREAM_RENDER_EVERY_DELTAS = 8;

/**
 * Render safe GitHub-flavored Markdown.
 *
 * While streaming, the incoming string is buffered and only re-parsed every
 * 200ms / 8 deltas so a fast model cannot thrash the React tree. The final
 * render is always immediate and complete.
 */
export function Article({ markdown, streaming }: ArticleProps) {
  const [rendered, setRendered] = useState(() => (streaming ? '' : markdown));
  const pendingRef = useRef(markdown);
  const deltaCountRef = useRef(0);
  const lastRenderAtRef = useRef(0);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!streaming) {
      pendingRef.current = markdown;
      deltaCountRef.current = 0;
      if (timerRef.current !== undefined) {
        window.clearTimeout(timerRef.current);
        timerRef.current = undefined;
      }
      setRendered(markdown);
      return;
    }

    pendingRef.current = markdown;
    deltaCountRef.current += 1;
    const now = Date.now();

    if (
      deltaCountRef.current >= STREAM_RENDER_EVERY_DELTAS ||
      now - lastRenderAtRef.current >= STREAM_THROTTLE_MS
    ) {
      deltaCountRef.current = 0;
      lastRenderAtRef.current = now;
      setRendered(markdown);
      return;
    }

    if (timerRef.current === undefined) {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = undefined;
        deltaCountRef.current = 0;
        lastRenderAtRef.current = Date.now();
        setRendered(pendingRef.current);
      }, STREAM_THROTTLE_MS);
    }
  }, [markdown, streaming]);

  useEffect(
    () => () => {
      if (timerRef.current !== undefined) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  const hasContent = rendered.trim().length > 0;

  return (
    <div className={styles.article}>
      {hasContent ? (
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[[rehypeSanitize, SANITIZE_SCHEMA]]}
          components={{
            a: ({ node: _node, ...props }) => (
              <a {...props} target="_blank" rel="noopener noreferrer" />
            ),
            img: ({ node: _node, alt }) =>
              alt ? <span className={styles.imageAlt}>[image: {alt}]</span> : null,
          }}
        >
          {rendered}
        </ReactMarkdown>
      ) : (
        <p className={styles.articlePlaceholder}>
          {streaming ? 'Starting article…' : 'No article content was generated.'}
        </p>
      )}
      {streaming ? <span className={styles.cursor} aria-hidden="true" /> : null}
    </div>
  );
}
