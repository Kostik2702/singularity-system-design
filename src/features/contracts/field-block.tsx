import { useEffect, useMemo, useRef, type RefObject } from 'react';
import type {
  FieldBlockViewProps,
  FieldRowCache,
  FieldRowData,
  FieldRowsInput,
  FieldViewProps,
} from '../../common/types/features/contracts/edit-fields';
import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import type { DataTableRow } from '../../common/types/ui/data-table';
import { FIELD_TYPES, ID_PREFIX, newId } from '../../model';
import { Button } from '../../ui/components/button';
import { DataTable } from '../../ui/components/data-table';
import { Icon } from '../../ui/components/icon';
import { useEditCommands, useEditSelect } from './edit-context';
import { pathKey, str } from './edit-support';
import { cellPath, fieldCells } from './field-cells';
import { NO_WARNINGS, memoByValue, noEnterRepeat, warningsAt } from './field-shared';
import { partRows } from './part-cards';
import { sameValue } from './same-value';

/** Блок полей: таблица правки с подписями колонок, скрытыми у ячеек, и «Добавить поле» (ux.md §2.3, п. 4). */
export function FieldBlock({ path, label }: Pick<FieldViewProps, 'path' | 'label'>) {
  const own = pathKey(path).slice(0, -1);
  const commands = useEditCommands();
  const view = useEditSelect((data) => ({
    fields: partRows(data.raw, path).map(({ part: field, at, key }): FieldRowData => ({
      at,
      key,
      name: str(field['name']),
      type: str(field['type']),
      required: field['required'] === true,
      description: str(field['description']),
    })),
    deferred: data.queue !== null,
    warnings:
      data.warnings.length === 0
        ? NO_WARNINGS
        : data.warnings.filter((warning) => pathKey(warning.path as ContractPath).startsWith(own)),
  }));

  return <FieldBlockView path={path} label={label} commands={commands} {...view} />;
}

const FieldBlockView = memoByValue(function FieldBlockView({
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

  return (
    <div ref={root} data-block={path.join('.')} className="flex flex-col gap-1">
      <h4 className="text-caption font-semibold text-muted">{label}</h4>
      {rows.length === 0 ? null : (
        <DataTable
          label={label}
          columns={[
            { key: 'name', header: t('field.name'), width: '24%' },
            { key: 'type', header: t('field.type'), width: '120px' },
            { key: 'required', header: t('field.required'), width: '64px' },
            { key: 'description', header: t('field.description') },
            { key: 'actions', header: t('field.actions'), headerHidden: true, width: '84px' },
          ]}
          rows={rows}
        />
      )}
      <div>
        <Button
          size="xs"
          variant="quiet"
          aria-label={`${t('field.add')}: ${label}`}
          data-add
          onKeyDown={noEnterRepeat}
          onClick={() => {
            const id = newId(ID_PREFIX.part);

            focusWhenShown(id);
            commands.addPart(path, { id, name: '', type: FIELD_TYPES[0] });
          }}
        >
          <Icon name="plus" size="xs" />
          {t('field.add')}
        </Button>
      </div>
    </div>
  );
});

/** FR-101: after «Добавить поле» the focus goes to the name of the new field, once it is rendered. */
function useNewFieldFocus(root: RefObject<HTMLDivElement | null>): (id: string) => void {
  const pendingFocusRef = useRef<string | null>(null);

  useEffect(() => focusNewField(root, pendingFocusRef));

  return (id) => {
    pendingFocusRef.current = id;
  };
}

function focusNewField(
  root: RefObject<HTMLDivElement | null>,
  pendingFocusRef: RefObject<string | null>,
): void {
  const id = pendingFocusRef.current;

  if (id === null) {
    return;
  }

  const input = Array.from(
    root.current?.querySelectorAll<HTMLInputElement>('[data-field-name]') ?? [],
  ).find((el) => el.dataset['fieldName'] === id);

  if (input === undefined) {
    return;
  }

  pendingFocusRef.current = null;
  input.focus();
}

/** Ячейки строки остаются теми же элементами, пока её входы те же по значению: таблица пропускает такую строку целиком. */
function fieldRows(
  { fields, deferred, warnings, path, commands }: FieldRowsInput,
  kept: RefObject<Map<string, FieldRowCache>>,
): DataTableRow[] {
  const nextKept = new Map<string, FieldRowCache>();
  const rows: DataTableRow[] = fields.map((field, i) => {
    const nameWarnings = warningsAt(warnings, cellPath(path, field.at, 'name'));
    const inputs = [field, i, fields.length, deferred, nameWarnings, path, commands];
    const hit = kept.current.get(field.key);
    const cells =
      hit !== undefined && sameValue(hit.inputs, inputs)
        ? hit.cells
        : fieldCells({
            field,
            index: i,
            total: fields.length,
            deferred,
            nameWarnings,
            path,
            commands,
          });

    nextKept.set(field.key, { inputs, cells });

    return { key: field.key, cells };
  });

  kept.current = nextKept;

  return rows;
}
