import type { ChangeEvent } from 'react';
import type { TextFieldViewProps } from '@/common/types/features/contracts/edit-fields';
import { Input } from '@/ui/components/input';
import { useFieldText } from '@/features/contracts/draft-input';
import { WarningNotices, focusMarkOf, memoByValue } from '@/features/contracts/field-shared';

export const TextFieldView = memoByValue(function TextFieldView({
  path,
  label,
  mono,
  hideLabel,
  numeric,
  deferred,
  placeholder,
  value,
  first,
  warnings,
  commands,
}: TextFieldViewProps) {
  const field = useFieldText(value, deferred, (text) => commands.set(path, text));

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const text = event.target.value;

    if (!numeric) {
      field.onChange(text);

      return;
    }

    const digits = text.replace(/\D/g, '');

    commands.set(path, digits === '' ? undefined : Number(digits));
  }

  return (
    <div className="flex flex-col gap-1">
      <Input
        label={label}
        hideLabel={hideLabel}
        value={field.value}
        placeholder={placeholder}
        className={mono ? 'font-mono' : undefined}
        inputMode={numeric ? 'numeric' : undefined}
        {...focusMarkOf(first)}
        onChange={handleChange}
        onBlur={field.onBlur}
      />
      <WarningNotices warnings={warnings} t={commands.t} />
    </div>
  );
});
