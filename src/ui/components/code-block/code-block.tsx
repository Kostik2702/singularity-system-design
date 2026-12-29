import { useEffect, useRef, useState } from 'react';
import type { CopyFeedback, CodeBlockProps } from '../../../common/types/ui/code-block';
import { COPY_FEEDBACK } from '../../../common/constants/ui/copy-feedback';
import { Button } from '../button';
import { Tag } from '../tag';
import { cx } from '../styles';

const FEEDBACK_MS = 2000;

/** Запись в буфер; отказ (или отсутствие буфера) - false, не исключение. */
async function copyToClipboard(code: string): Promise<boolean> {
  try {
    if (!navigator.clipboard) {
      return false;
    }

    await navigator.clipboard.writeText(code);

    return true;
  } catch {
    return false;
  }
}

/** Отклик, что стоит на кнопке вместо «Копировать»; без отклика - `null`. */
function feedbackText(feedback: CopyFeedback, copiedLabel?: string, copyFailedLabel?: string) {
  if (feedback === COPY_FEEDBACK.copied) {
    return copiedLabel;
  }

  if (feedback === COPY_FEEDBACK.failed) {
    return copyFailedLabel;
  }

  return null;
}

/**
 * Пример кода: pre с подписью, меткой и кнопкой «Копировать». Высота ограничена (260px),
 * pre получает фокус (tabIndex=0), чтобы длинный пример прокручивался с клавиатуры.
 */
export function CodeBlock({
  code,
  caption,
  label,
  copyLabel,
  copyName,
  onCopy,
  copiedLabel,
  copyFailedLabel,
  codeLabel,
  className,
}: CodeBlockProps) {
  const [feedback, setFeedback] = useState<CopyFeedback>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true);

  // Размонтирование гасит таймер и позднее решение промиса записи.
  useEffect(() => {
    alive.current = true;

    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const show = (next: CopyFeedback) => {
    clearTimeout(timer.current);
    setFeedback(next);
    timer.current = setTimeout(() => setFeedback(null), FEEDBACK_MS);
  };

  const copy = () => {
    if (onCopy) {
      onCopy(code);

      return;
    }

    void copyToClipboard(code).then((ok) => {
      if (!alive.current) {
        return;
      }

      const text = ok ? copiedLabel : copyFailedLabel;

      if (text) {
        show(ok ? COPY_FEEDBACK.copied : COPY_FEEDBACK.failed);
      }
    });
  };

  const message = feedbackText(feedback, copiedLabel, copyFailedLabel);

  return (
    <figure className={cx('m-0 overflow-hidden rounded-md border border-border', className)}>
      <figcaption className="flex items-center gap-2 border-b border-border bg-field py-1 pr-1.5 pl-2.5 text-caption text-muted">
        <span className="min-w-0">{caption}</span>
        {label ? <Tag>{label}</Tag> : null}
        <span className="flex-1" />
        {copyLabel ? (
          <span aria-live="polite" className="inline-flex">
            <Button
              variant="quiet"
              size="xs"
              onClick={copy}
              aria-label={feedback === null ? copyName : undefined}
            >
              {message ?? copyLabel}
            </Button>
          </span>
        ) : null}
      </figcaption>
      <pre
        tabIndex={0}
        role={codeLabel ? 'region' : undefined}
        aria-label={codeLabel}
        className="m-0 max-h-65 overflow-auto bg-panel p-2.5 font-mono text-mono leading-normal text-text outline-accent outline-offset-[-2px] focus-visible:outline-2"
      >
        {code}
      </pre>
    </figure>
  );
}
