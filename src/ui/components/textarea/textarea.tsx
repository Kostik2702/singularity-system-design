import { useId, type ComponentProps, type ReactNode } from 'react';
import { cx, fieldClass } from '../styles';

export type TextareaProps = Omit<ComponentProps<'textarea'>, 'children'> & {
  /** Подпись поля: рендерится настоящим <label for>. */
  label: ReactNode;
};

/** Атрибуты data-preview-hover / data-preview-focus показывают состояния в галерее без мыши. */
export function Textarea({ label, id, className, ...rest }: TextareaProps) {
  const autoId = useId();
  const textareaId = id ?? autoId;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={textareaId} className="text-caption text-muted">
        {label}
      </label>
      <textarea
        rows={3}
        {...rest}
        id={textareaId}
        className={cx('min-h-control-md resize-y', fieldClass, 'py-1', className)}
      />
    </div>
  );
}
