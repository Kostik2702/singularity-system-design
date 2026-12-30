import type { NameCellProps } from '@/common/types/features/contracts/edit/edit-fields';
import { DraftInput } from '@/features/contracts/edit/draft-input';
import { WarningNotices, memoByValue } from '@/features/contracts/edit/field-shared';
import { cellPath } from './cell-path';

export const NameCell = memoByValue(function NameCell({
  path,
  at,
  name,
  isDeferred,
  warnings,
  commands,
}: NameCellProps) {
  const { t } = commands;

  return (
    <div className="flex flex-col gap-1">
      <DraftInput
        label={t('field.name')}
        isLabelHidden
        className="font-mono"
        data-field-name={at}
        value={name}
        isDeferred={isDeferred}
        onCommit={(text) => commands.set(cellPath(path, at, 'name'), text)}
      />
      <WarningNotices warnings={warnings} t={t} />
    </div>
  );
});
