import type { ChangeEvent } from 'react';
import type { InspectorTextFieldProps } from '@/common/types/features/editor/inspector/inspector-fields';
import { Input } from '@/ui/components/input';
import {
  useBlurOnOverlayOpen,
  useIsOverlayOpen,
} from '@/features/editor/inspector/use-overlay-open';
import { useDraft } from './use-draft';

export function TextField({
  label,
  value,
  onCommit,
  testId,
  canBeEmpty = true,
}: InspectorTextFieldProps) {
  const draft = useDraft(value);
  const isUnderOverlay = useIsOverlayOpen();
  const ref = useBlurOnOverlayOpen<HTMLInputElement>();

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    draft.onChange(event.target.value);

    if (canBeEmpty || event.target.value.trim() !== '') {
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
