import { useId, type ComponentProps, type ReactNode } from 'react';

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
      <input
        {...rest}
        id={inputId}
        className={`h-control-md rounded-md border border-border bg-field px-2 text-body text-text outline-accent outline-offset-1 placeholder:text-faint enabled:hover:border-edge focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50 data-preview-hover:border-edge data-preview-focus:outline-2${className ? ` ${className}` : ''}`}
      />
    </div>
  );
}
