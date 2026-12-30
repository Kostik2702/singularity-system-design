import type { RefObject } from 'react';
import type {
  FieldRowCache,
  FieldRowsInput,
} from '@/common/types/features/contracts/edit/edit-fields';
import type { DataTableRow } from '@/common/types/ui/components/data-table';
import { warningsAt } from '@/features/contracts/edit/field-shared';
import { isSameValue } from '@/features/contracts/same-value';
import { cellPath } from './cell-path';
import { fieldCells } from './field-cells';

/** A row with equal inputs keeps the same cell elements, so the table skips it as a whole. */
export function fieldRows(
  { fields, isDeferred, warnings, path, commands }: FieldRowsInput,
  kept: RefObject<Map<string, FieldRowCache>>,
): DataTableRow[] {
  const nextKept = new Map<string, FieldRowCache>();
  const rows: DataTableRow[] = fields.map((field, i) => {
    const nameWarnings = warningsAt(warnings, cellPath(path, field.at, 'name'));
    const inputs = [field, i, fields.length, isDeferred, nameWarnings, path, commands];
    const cells =
      unchangedCells(kept.current.get(field.key), inputs) ??
      fieldCells({
        field,
        index: i,
        total: fields.length,
        isDeferred,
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

function unchangedCells(hit: FieldRowCache | undefined, inputs: unknown[]) {
  if (hit === undefined || !isSameValue(hit.inputs, inputs)) {
    return undefined;
  }

  return hit.cells;
}
