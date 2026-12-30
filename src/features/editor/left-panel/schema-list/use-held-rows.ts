import { useState } from 'react';
import type {
  HeldRows,
  HeldRowsOptions,
} from '@/common/types/features/editor/left-panel/held-rows';
import type { HeldSchemaRow } from '@/common/types/features/editor/left-panel/schema-list';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import { neighbours } from '@/features/editor/left-panel/focus-row';
import { passFocusOn } from './row-focus';

export function useHeldRows({ schemas, onRename }: HeldRowsOptions): HeldRows {
  const [renaming, setRenaming] = useState<HeldSchemaRow | null>(null);
  const [deleting, setDeleting] = useState<HeldSchemaRow | null>(null);
  // A row being renamed or deleted does not vanish from under the hands when its schema leaves the
  // project
  const rows = withHeld(schemas, [renaming, deleting]);

  function closeName(id: string) {
    setRenaming((current) => (current?.entry.id === id ? null : current));
  }

  async function renameSchema(id: string, name: string) {
    const ok = (await onRename(id, name)) !== false;

    // The user may have moved on to another row while the write ran
    if (ok) {
      closeName(id);
    }

    return ok;
  }

  function release(row: HeldSchemaRow | null, section: HTMLElement | null) {
    if (row === null || isListed(schemas, row)) {
      return;
    }

    if (section) {
      passFocusOn(section, row.entry.id, neighbours(rows, row.entry.id));
    }
  }

  return { renaming, deleting, rows, setRenaming, setDeleting, closeName, renameSchema, release };
}

function isListed(schemas: readonly ProjectSchemaEntry[], row: HeldSchemaRow): boolean {
  return schemas.some((schema) => schema.id === row.entry.id);
}

/** A missing held row goes back to the place it had. */
function withHeld(
  schemas: readonly ProjectSchemaEntry[],
  held: readonly (HeldSchemaRow | null)[],
): readonly ProjectSchemaEntry[] {
  let rows = schemas;

  for (const row of held) {
    if (row !== null && !isListed(rows, row)) {
      rows = [...rows.slice(0, row.at), row.entry, ...rows.slice(row.at)];
    }
  }

  return rows;
}
