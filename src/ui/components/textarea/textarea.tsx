import { useId, type ReactElement } from 'react';
import type { TextareaProps } from '@/common/types/ui/components/textarea';
import { joinClassNames, fieldClass } from '@/ui/components/styles';

/**
 * A hidden copy of the text gives the height, as old WebKit has no `field-sizing`.
 * `contain: layout` keeps typing fast, `min-w-41` keeps the table column as wide as before.
 * See docs/code/ui-components.md
 */
const growBox =
  "relative grid min-w-41 text-body [contain:layout] after:invisible after:min-h-control-md after:w-0 after:min-w-full after:border after:border-transparent after:px-2 after:py-[calc((var(--spacing-control-md)-2px-var(--text-body)*var(--text-body--line-height))/2)] after:break-words after:whitespace-pre-wrap after:content-[attr(data-copy)_'_']";
/** One line stands in the middle of 32px, as in a single-line field. */
const growField =
  'absolute inset-0 h-full w-full resize-none overflow-hidden py-[calc((var(--spacing-control-md)-2px-var(--text-body)*var(--text-body--line-height))/2)]';

/** Rows of a field that does not grow by itself. */
const FIXED_ROWS = 3;

export function Textarea({
  label,
  isLabelHidden = false,
  shouldAutoGrow = false,
  id,
  className,
  ...rest
}: TextareaProps) {
  const autoId = useId();
  const textareaId = id ?? autoId;
  const field = (
    <textarea
      rows={shouldAutoGrow ? 1 : FIXED_ROWS}
      {...rest}
      id={textareaId}
      className={joinClassNames(
        'min-h-control-md',
        fieldClass,
        shouldAutoGrow ? growField : 'resize-y py-1',
        className,
      )}
    />
  );

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={textareaId} className={isLabelHidden ? 'sr-only' : 'text-caption text-muted'}>
        {label}
      </label>
      {shouldAutoGrow ? growingField(field, rest.value) : field}
    </div>
  );
}

function growingField(field: ReactElement, value: TextareaProps['value']) {
  // The field shows `\r\n` from a file as one break, and the copy must do the same
  return (
    <div data-copy={String(value ?? '').replace(/\r\n?/g, '\n')} className={growBox}>
      {field}
    </div>
  );
}
