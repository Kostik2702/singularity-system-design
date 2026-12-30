import type { SegmentedFieldViewProps } from '@/common/types/features/contracts/edit/edit-fields';
import { SegmentedControl } from '@/ui/components/segmented';
import { focusMarkOf, memoByValue } from '@/features/contracts/edit/field-shared';

export const SegmentedFieldView = memoByValue(function SegmentedFieldView({
  path,
  label,
  options,
  value,
  isFirst,
  commands,
}: SegmentedFieldViewProps) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1">
      <span aria-hidden="true" className="text-caption text-muted">
        {label}
      </span>
      <SegmentedControl
        aria-label={label}
        options={[...options]}
        value={value}
        {...focusMarkOf(isFirst)}
        onValueChange={(next) => commands.set(path, next)}
      />
    </div>
  );
});
