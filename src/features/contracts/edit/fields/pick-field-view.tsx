import type { PickFieldViewProps } from '@/common/types/features/contracts/edit/edit-fields';
import { Select } from '@/ui/components/select';
import {
  WarningNotices,
  focusMarkOf,
  memoByValue,
  noEnterRepeat,
} from '@/features/contracts/edit/field-shared';

export const PickFieldView = memoByValue(function PickFieldView({
  path,
  label,
  options,
  isLabelHidden,
  value,
  isFirst,
  warnings,
  commands,
}: PickFieldViewProps) {
  return (
    <div className="flex flex-col gap-1">
      <Select
        label={label}
        isLabelHidden={isLabelHidden}
        options={[...options]}
        value={value}
        {...focusMarkOf(isFirst)}
        // Focus also lands on the list after a delete, and a held Enter must not open it.
        onKeyDown={noEnterRepeat}
        onValueChange={(next) => commands.set(path, next)}
      />
      <WarningNotices warnings={warnings} t={commands.t} />
    </div>
  );
});
