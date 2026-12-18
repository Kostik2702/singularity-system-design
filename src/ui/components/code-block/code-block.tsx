import type { ReactNode } from 'react';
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
  /** Копирование: по умолчанию в буфер обмена, свой обработчик получает текст примера. */
  onCopy?: (code: string) => void;
  /** Доступное имя прокручиваемой области кода; по умолчанию не задано. */
  codeLabel?: string;
  className?: string;
};

function copyToClipboard(code: string) {
  void navigator.clipboard?.writeText(code).catch(() => {});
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
  onCopy,
  codeLabel,
  className,
}: CodeBlockProps) {
  return (
    <figure className={cx('m-0 overflow-hidden rounded-md border border-border', className)}>
      <figcaption className="flex items-center gap-2 border-b border-border bg-field py-1 pr-1.5 pl-2.5 text-caption text-muted">
        <span className="min-w-0">{caption}</span>
        {label ? <Tag>{label}</Tag> : null}
        <span className="flex-1" />
        {copyLabel ? (
          <Button variant="quiet" size="xs" onClick={() => (onCopy ?? copyToClipboard)(code)}>
            {copyLabel}
          </Button>
        ) : null}
      </figcaption>
      <pre
        tabIndex={0}
        aria-label={codeLabel}
        className="m-0 max-h-65 overflow-auto bg-panel p-2.5 font-mono text-mono leading-normal text-text outline-accent outline-offset-[-2px] focus-visible:outline-2"
      >
        {code}
      </pre>
    </figure>
  );
}
