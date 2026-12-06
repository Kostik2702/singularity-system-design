import { useId, type ComponentProps, type ReactNode } from 'react';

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
        className={`min-h-control-md resize-y rounded-md border border-border bg-field px-2 py-1 text-body text-text outline-accent outline-offset-1 placeholder:text-faint enabled:hover:border-edge focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50 data-preview-hover:border-edge data-preview-focus:outline-2${className ? ` ${className}` : ''}`}
      />
    </div>
  );
}
