import type { ComponentProps } from 'react';
import { cx } from '../styles';

export type TagTone = 'neutral' | 'success' | 'danger' | 'accent' | 'warning';

export type TagProps = ComponentProps<'span'> & {
  tone?: TagTone;
  /** Длинное значение без пробелов (путь, имя сервиса) переносится внутри метки, а не выходит за край. */
  wrap?: boolean;
};

const toneClass: Record<TagTone, string> = {
  neutral: 'border-border text-muted',
  success: 'border-success/45 text-success-text',
  danger: 'border-danger/45 text-danger',
  accent: 'border-accent/45 text-accent-text',
  warning: 'border-warning/45 text-warning',
};

/** Короткая моно-метка с тоном: код ответа, метод, роль, тип содержимого. Не интерактивная. */
export function Tag({ tone = 'neutral', wrap = false, className, ...rest }: TagProps) {
  return (
    <span
      {...rest}
      data-tone={tone}
      className={cx(
        'inline-flex items-center rounded-sm border px-1.5 font-mono text-mono font-medium',
        // строка переносимой метки 16px: в одну строку она той же высоты 18px, что и обычная
        wrap
          ? 'min-h-4.5 max-w-full leading-4 wrap-anywhere'
          : 'h-4.5 shrink-0 leading-none whitespace-nowrap',
        toneClass[tone],
        className,
      )}
    />
  );
}
