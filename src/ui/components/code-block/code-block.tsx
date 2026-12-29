import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../button';
import { Tag } from '../tag';
import { cx } from '../styles';

export type CodeBlockProps = {
  /** Текст примера; показывается как есть, без подсветки. */
  code: string;
  /** Подпись над примером. */
  caption: ReactNode;
  /** Метка рядом с подписью (например, «json»); без неё не рисуется. */
  label?: ReactNode;
  /** Подпись кнопки копирования; без неё кнопки нет. */
  copyLabel?: string;
  /** Готовое доступное имя кнопки копирования (различает несколько блоков); на время отклика снимается, имя = текст отклика. */
  copyName?: string;
  /** Копирование: по умолчанию в буфер обмена, свой обработчик получает текст примера. */
  onCopy?: (code: string) => void;
  /** Отклик об успешном копировании в буфер (~2 с вместо кнопки); без него отклика нет. */
  copiedLabel?: string;
  /** Отклик об отказе буфера обмена; без него отказ молчит. */
  copyFailedLabel?: string;
  /** Доступное имя прокручиваемой области кода; по умолчанию не задано. Задано - pre получает role=region (aria-label на generic запрещён ARIA 1.2); не задано - роли нет. */
  codeLabel?: string;
  className?: string;
};

const FEEDBACK_MS = 2000;

type Feedback = 'copied' | 'failed' | null;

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
function feedbackText(feedback: Feedback, copiedLabel?: string, copyFailedLabel?: string) {
  if (feedback === 'copied') {
    return copiedLabel;
  }

  if (feedback === 'failed') {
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
  const [feedback, setFeedback] = useState<Feedback>(null);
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

  const show = (next: Feedback) => {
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
        show(ok ? 'copied' : 'failed');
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
