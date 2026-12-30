import type { ReactNode } from 'react';
import type { LeftColumnProps } from '@/common/types/features/editor/screen/left-column';
import type { SchemaOperationResult } from '@/common/types/features/editor/session/project-session';
import { useTranslation } from '@/i18n';
import { Palette, SchemaList } from '@/features/editor/left-panel';

function isDone(result: SchemaOperationResult) {
  return result.ok;
}

export function LeftColumn({
  onAdd,
  onCreate,
  onRename,
  onDelete,
  ...list
}: LeftColumnProps): ReactNode {
  const { t } = useTranslation();

  return (
    // Relative: hidden sr-only labels are placed against this column, otherwise they make the page
    // scroll.
    <aside
      aria-label={t('editor.left.diagramsLabel')}
      className="relative flex min-w-60 flex-1 flex-col gap-5 overflow-y-auto border-r border-border bg-panel p-3"
    >
      <SchemaList
        {...list}
        onCreate={async (name) => isDone(await onCreate(name))}
        onRename={async (id, name) => isDone(await onRename(id, name))}
        onDelete={async (id) => isDone(await onDelete(id))}
      />
      {onAdd ? <Palette onAdd={onAdd} /> : null}
    </aside>
  );
}
