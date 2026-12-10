import { useId, type ComponentProps, type ReactNode } from 'react';
import { cx, fieldClass } from '../styles';

export type InputProps = Omit<ComponentProps<'input'>, 'children'> & {
  /** Подпись поля: рендерится настоящим <label for>. */
  label: ReactNode;
};

/** Атрибуты data-preview-hover / data-preview-focus показывают состояния в галерее без мыши. */
export function Input({ label, id, className, ...rest }: InputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className="text-caption text-muted">
        {label}
      </label>
      <input {...rest} id={inputId} className={cx('h-control-md', fieldClass, className)} />
    </div>
  );
}
