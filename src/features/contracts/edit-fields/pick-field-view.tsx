import type { PickFieldViewProps } from '@/common/types/features/contracts/edit-fields';
import { Select } from '@/ui/components/select';
import {
  WarningNotices,
  focusMarkOf,
  memoByValue,
  noEnterRepeat,
} from '@/features/contracts/field-shared';

export const PickFieldView = memoByValue(function PickFieldView({
  path,
  label,
  options,
  hideLabel,
  value,
  first,
  warnings,
  commands,
}: PickFieldViewProps) {
  return (
    <div className="flex flex-col gap-1">
      <Select
        label={label}
        hideLabel={hideLabel}
        options={[...options]}
        value={value}
        {...focusMarkOf(first)}
        // фокус приходит на список и после «Удалить» (SSD-808): зажатый Enter не должен его раскрывать
        onKeyDown={noEnterRepeat}
        onValueChange={(next) => commands.set(path, next)}
      />
      <WarningNotices warnings={warnings} t={commands.t} />
    </div>
  );
});
