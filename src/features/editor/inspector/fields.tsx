import { useState } from 'react';
import type { SchemaNode } from '../../../common/types/model/schema/schema';
import type { SelectOption } from '../../../common/types/ui/select';
import { useTranslation } from '../../../i18n';
import { Input } from '../../../ui/components/input';
import { Textarea } from '../../../ui/components/textarea';
import { useBlurOnOverlayOpen, useOverlayOpen } from './use-overlay-open';

/**
 * Модель обрезает пробелы по краям при каждой правке, поэтому поле, целиком управляемое значением
 * из схемы, не дало бы набрать пробел. Пока поле в фокусе, показывается набранный текст.
 */
export function useDraft(value: string) {
  const [draft, setDraft] = useState<string | null>(null);

  return {
    value: draft ?? value,
    onChange: setDraft,
    onBlur: () => setDraft(null),
  };
}

export function TextField({
  label,
  value,
  onCommit,
  testId,
  allowEmpty = true,
}: {
  label: string;
  value: string;
  onCommit(value: string): void;
  testId?: string;
  /** false: пустую строку не отправлять (название узла обязательно). */
  allowEmpty?: boolean;
}) {
  const draft = useDraft(value);
  const overlayOpen = useOverlayOpen();
  const ref = useBlurOnOverlayOpen<HTMLInputElement>();

  return (
    <Input
      ref={ref}
      label={label}
      data-testid={testId}
      readOnly={overlayOpen}
      value={draft.value}
      onBlur={draft.onBlur}
      onChange={(e) => {
        draft.onChange(e.target.value);

        if (allowEmpty || e.target.value.trim() !== '') {
          onCommit(e.target.value);
        }
      }}
    />
  );
}

export function AreaField({
  label,
  value,
  onCommit,
  testId,
}: {
  label: string;
  value: string;
  onCommit(value: string): void;
  testId: string;
}) {
  const draft = useDraft(value);
  const overlayOpen = useOverlayOpen();
  const ref = useBlurOnOverlayOpen<HTMLTextAreaElement>();

  return (
    <Textarea
      ref={ref}
      label={label}
      data-testid={testId}
      readOnly={overlayOpen}
      value={draft.value}
      onBlur={draft.onBlur}
      onChange={(e) => {
        draft.onChange(e.target.value);
        onCommit(e.target.value);
      }}
    />
  );
}

export function typeOptions(
  defs: readonly { key: string; label: string }[],
  current: string,
): SelectOption[] {
  const options = defs.map((d) => ({ value: d.key, label: d.label }));

  // Незнакомый тип остаётся в списке, чтобы выбор показывал его, а не пустое место.
  if (!defs.some((d) => d.key === current)) {
    options.push({ value: current, label: current });
  }

  return options;
}

function readProp(props: SchemaNode['props'], key: string): string {
  const value = props?.[key];

  return typeof value === 'string' ? value : '';
}

export function TypeFields({
  fields,
  props,
  onChange,
}: {
  fields: readonly { key: string; labelKey: string }[];
  props: SchemaNode['props'];
  onChange(props: Record<string, unknown>): void;
}) {
  const { t } = useTranslation();

  return (
    <>
      {fields.map((field) => (
        <TextField
          key={field.key}
          label={t(field.labelKey, field.key)}
          testId={`inspector-field-${field.key}`}
          value={readProp(props, field.key)}
          onCommit={(value) => onChange({ ...props, [field.key]: value })}
        />
      ))}
    </>
  );
}
