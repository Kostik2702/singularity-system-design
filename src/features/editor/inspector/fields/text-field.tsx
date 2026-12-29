import type { ChangeEvent } from 'react';
import type { InspectorTextFieldProps } from '@/common/types/features/editor/inspector-fields';
import { Input } from '@/ui/components/input';
import { useBlurOnOverlayOpen, useOverlayOpen } from '@/features/editor/inspector/use-overlay-open';
import { useDraft } from './use-draft';

export function TextField({
  label,
  value,
  onCommit,
  testId,
  allowEmpty = true,
}: InspectorTextFieldProps) {
  const draft = useDraft(value);
  const isUnderOverlay = useOverlayOpen();
  const ref = useBlurOnOverlayOpen<HTMLInputElement>();

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    draft.onChange(event.target.value);

    if (allowEmpty || event.target.value.trim() !== '') {
      onCommit(event.target.value);
    }
  }

  return (
    <Input
      ref={ref}
      label={label}
      data-testid={testId}
      readOnly={isUnderOverlay}
      value={draft.value}
      onBlur={draft.onBlur}
      onChange={handleChange}
    />
  );
}
