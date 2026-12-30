import type { SegFieldViewProps } from '@/common/types/features/contracts/edit-fields';
import { SegmentedControl } from '@/ui/components/segmented';
import { focusMarkOf, memoByValue } from '@/features/contracts/field-shared';

export const SegFieldView = memoByValue(function SegFieldView({
  path,
  label,
  options,
  value,
  isFirst,
  commands,
}: SegFieldViewProps) {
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
