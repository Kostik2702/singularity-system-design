import { useMemo, useRef } from 'react';
import type {
  FieldBlockViewProps,
  FieldRowCache,
} from '@/common/types/features/contracts/edit-fields';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import { FIELD_TYPES, ID_PREFIX, newId } from '@/model';
import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { pathKey } from '@/features/contracts/edit-support';
import { memoByValue, noEnterRepeat } from '@/features/contracts/field-shared';
import { fieldRows } from './field-rows';
import { FieldTable } from './field-table';
import { useNewFieldFocus } from './use-new-field-focus';

export const FieldBlockView = memoByValue(function FieldBlockView({
  path: blockPath,
  label,
  fields,
  deferred,
  warnings,
  commands,
}: FieldBlockViewProps) {
  const { t } = commands;
  // путь приходит новым массивом на каждую отрисовку родителя: ячейкам отдаём один и тот же, пока он тот же по значению
  const pathJson = pathKey(blockPath);
  const path = useMemo(() => JSON.parse(pathJson) as ContractPath, [pathJson]);
  const root = useRef<HTMLDivElement>(null);
  const focusWhenShown = useNewFieldFocus(root);
  const kept = useRef(new Map<string, FieldRowCache>());
  const rows = fieldRows({ fields, deferred, warnings, path, commands }, kept);

  function handleAddClick() {
    const id = newId(ID_PREFIX.part);

    focusWhenShown(id);
    commands.addPart(path, { id, name: '', type: FIELD_TYPES[0] });
  }

  return (
    <div ref={root} data-block={path.join('.')} className="flex flex-col gap-1">
      <h4 className="text-caption font-semibold text-muted">{label}</h4>
      <FieldTable label={label} rows={rows} t={t} />
      <div>
        <Button
          size="xs"
          variant="quiet"
          aria-label={`${t('field.add')}: ${label}`}
          data-add
          onKeyDown={noEnterRepeat}
          onClick={handleAddClick}
        >
          <Icon name="plus" size="xs" />
          {t('field.add')}
        </Button>
      </div>
    </div>
  );
});
