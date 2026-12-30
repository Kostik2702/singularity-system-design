import type { AreaFieldViewProps } from '@/common/types/features/contracts/edit/edit-fields';
import type { TextareaProps } from '@/common/types/ui/components/textarea';
import { Textarea } from '@/ui/components/textarea';
import { useFieldText } from '@/features/contracts/edit/draft-input';
import { WarningNotices, focusMarkOf, memoByValue } from '@/features/contracts/edit/field-shared';

export const AreaFieldView = memoByValue(function AreaFieldView({
  path,
  label,
  isMonospace,
  rows,
  isDeferred,
  value,
  isFirst,
  warnings,
  commands,
}: AreaFieldViewProps) {
  const field = useFieldText(value, isDeferred, (text) => commands.set(path, text));

  return (
    <div className="flex flex-col gap-1">
      <Textarea
        label={label}
        value={field.value}
        className={isMonospace ? 'font-mono' : undefined}
        {...rowsAttribute(rows)}
        {...focusMarkOf(isFirst)}
        onChange={(event) => field.onChange(event.target.value)}
        onBlur={field.onBlur}
      />
      <WarningNotices warnings={warnings} t={commands.t} />
    </div>
  );
});

// `rows: undefined` would override the default number of rows of `Textarea`, so the attribute is left out.
function rowsAttribute(rows: number | undefined): Pick<TextareaProps, 'rows'> {
  const attribute: Pick<TextareaProps, 'rows'> = {};

  if (rows !== undefined) {
    attribute.rows = rows;
  }

  return attribute;
}
