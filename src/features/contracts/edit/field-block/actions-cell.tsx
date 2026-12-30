import type { ActionsCellProps } from '@/common/types/features/contracts/edit/edit-fields';
import { IconButton } from '@/ui/components/icon-button';
import { memoByValue, noEnterRepeat } from '@/features/contracts/edit/field-shared';
import { MoveButtons, moveRow, removeRow } from '@/features/contracts/edit/part-cards';

export const ActionsCell = memoByValue(function ActionsCell({
  path,
  at,
  name,
  index,
  total,
  commands,
}: ActionsCellProps) {
  const { t } = commands;

  return (
    <div className="flex h-8 items-center gap-0.5">
      <MoveButtons
        index={index}
        total={total}
        t={t}
        onMove={(to) => moveRow(commands, { path, at }, to)}
      />
      <IconButton
        icon="trash"
        size={24}
        aria-label={t('field.delete', { name })}
        onKeyDown={noEnterRepeat}
        onClick={(event) => removeRow(commands, { path, at, place: index }, event.currentTarget)}
      />
    </div>
  );
});
