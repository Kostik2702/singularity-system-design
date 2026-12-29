import type { RefObject } from 'react';
import type { FieldRowCache, FieldRowsInput } from '@/common/types/features/contracts/edit-fields';
import type { DataTableRow } from '@/common/types/ui/data-table';
import { warningsAt } from '@/features/contracts/field-shared';
import { sameValue } from '@/features/contracts/same-value';
import { cellPath } from './cell-path';
import { fieldCells } from './field-cells';

/** Ячейки строки остаются теми же элементами, пока её входы те же по значению: таблица пропускает такую строку целиком. */
export function fieldRows(
  { fields, deferred, warnings, path, commands }: FieldRowsInput,
  kept: RefObject<Map<string, FieldRowCache>>,
): DataTableRow[] {
  const nextKept = new Map<string, FieldRowCache>();
  const rows: DataTableRow[] = fields.map((field, i) => {
    const nameWarnings = warningsAt(warnings, cellPath(path, field.at, 'name'));
    const inputs = [field, i, fields.length, deferred, nameWarnings, path, commands];
    const cells =
      unchangedCells(kept.current.get(field.key), inputs) ??
      fieldCells({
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

/** The cells built last time, if nothing they were built from has changed. */
function unchangedCells(hit: FieldRowCache | undefined, inputs: unknown[]) {
  if (hit === undefined || !sameValue(hit.inputs, inputs)) {
    return undefined;
  }

  return hit.cells;
}
