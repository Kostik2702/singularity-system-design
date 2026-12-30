import type { ChangeEvent } from 'react';
import type { TextFieldViewProps } from '@/common/types/features/contracts/edit/edit-fields';
import { Input } from '@/ui/components/input';
import { useFieldText } from '@/features/contracts/edit/draft-input';
import { WarningNotices, focusMarkOf, memoByValue } from '@/features/contracts/edit/field-shared';

export const TextFieldView = memoByValue(function TextFieldView({
  path,
  label,
  isMonospace,
  isLabelHidden,
  isNumeric,
  isDeferred,
  placeholder,
  value,
  isFirst,
  warnings,
  commands,
}: TextFieldViewProps) {
  const field = useFieldText(value, isDeferred, (text) => commands.set(path, text));

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const text = event.target.value;

    if (!isNumeric) {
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
        isLabelHidden={isLabelHidden}
        value={field.value}
        placeholder={placeholder}
        className={isMonospace ? 'font-mono' : undefined}
        inputMode={isNumeric ? 'numeric' : undefined}
        {...focusMarkOf(isFirst)}
        onChange={handleChange}
        onBlur={field.onBlur}
      />
      <WarningNotices warnings={warnings} t={commands.t} />
    </div>
  );
});
