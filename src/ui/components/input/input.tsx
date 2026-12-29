import { useId, type ComponentProps, type ReactNode } from 'react';
import { cx, fieldClass } from '../styles';

export type InputProps = Omit<ComponentProps<'input'>, 'children'> & {
  /** Подпись поля: рендерится настоящим <label for>. */
  label: ReactNode;
  /** Подпись остаётся в DOM как доступное имя, но скрыта с экрана (sr-only): для ячейки таблицы. */
  hideLabel?: boolean;
};

/** Атрибуты data-preview-hover / data-preview-focus показывают состояния в галерее без мыши. */
export function Input({ label, hideLabel = false, id, className, ...rest }: InputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className={hideLabel ? 'sr-only' : 'text-caption text-muted'}>
        {label}
      </label>
      <input {...rest} id={inputId} className={cx('h-control-md', fieldClass, className)} />
    </div>
  );
}
