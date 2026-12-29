import type { FieldDef } from '@/common/types/model/registry';
import type { SchemaNode } from '@/common/types/model/schema/schema';

export interface InspectorTextFieldProps {
  label: string;
  value: string;
  onCommit(value: string): void;
  testId?: string;
  /** False: an empty string is not sent, as a node title is required. */
  allowEmpty?: boolean;
}

export interface InspectorAreaFieldProps extends Pick<
  InspectorTextFieldProps,
  'label' | 'value' | 'onCommit'
> {
  testId: string;
}

export interface InspectorTypeFieldsProps {
  fields: readonly Pick<FieldDef, 'key' | 'labelKey'>[];
  props: SchemaNode['props'];
  onChange(props: Record<string, unknown>): void;
}
