import type { InspectorTypeFieldsProps } from '../../../../common/types/features/editor/inspector-fields';
import type { SchemaNode } from '../../../../common/types/model/schema/schema';
import { useTranslation } from '../../../../i18n';
import { TextField } from './text-field';

function readProp(props: SchemaNode['props'], key: string): string {
  const value = props?.[key];

  return typeof value === 'string' ? value : '';
}

export function TypeFields({ fields, props, onChange }: InspectorTypeFieldsProps) {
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
