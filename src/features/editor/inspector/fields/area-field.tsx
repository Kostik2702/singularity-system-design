import type { ChangeEvent } from 'react';
import type { InspectorAreaFieldProps } from '@/common/types/features/editor/inspector/inspector-fields';
import { Textarea } from '@/ui/components/textarea';
import {
  useBlurOnOverlayOpen,
  useIsOverlayOpen,
} from '@/features/editor/inspector/use-overlay-open';
import { useDraft } from './use-draft';

export function AreaField({ label, value, onCommit, testId }: InspectorAreaFieldProps) {
  const draft = useDraft(value);
  const isUnderOverlay = useIsOverlayOpen();
  const ref = useBlurOnOverlayOpen<HTMLTextAreaElement>();

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    draft.onChange(event.target.value);
    onCommit(event.target.value);
  }

  return (
    <Textarea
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
