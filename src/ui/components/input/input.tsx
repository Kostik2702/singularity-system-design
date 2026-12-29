import { useId } from 'react';
import type { InputProps } from '@/common/types/ui/input';
import { cx, fieldClass } from '@/ui/components/styles';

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
