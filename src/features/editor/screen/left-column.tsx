import type { ReactNode } from 'react';
import { useTranslation } from '../../../i18n';
import type { ProjectSchemaEntry } from '../../../model';
import { Palette, SchemaList } from '../left-panel';
import type { OperationResult } from './project-session';

export interface LeftColumnProps {
  schemas: readonly ProjectSchemaEntry[];
  activeId: string | null;
  onSelect(id: string): void;
  onCreate(name: string): Promise<OperationResult>;
  onRename(id: string, name: string): Promise<OperationResult>;
  onDelete(id: string): Promise<OperationResult>;
  /** See `SchemaList`; given only while no schema is open. */
  holdFirst?: () => () => void;
  /** See `SchemaList`. */
  holdOpen?: (newer?: (closing?: true) => void) => () => void;
  /** Palette needs an open sheet; without `onAdd` it is not shown. */
  onAdd?: (type: string) => void;
}

const done = (result: OperationResult) => result.ok;

export function LeftColumn({
  onAdd,
  onCreate,
  onRename,
  onDelete,
  ...list
}: LeftColumnProps): ReactNode {
  const { t } = useTranslation();

  return (
    // relative: hidden sr-only labels are placed against this column, otherwise they make the page scroll.
    <aside
      aria-label={t('editor.left.diagramsLabel')}
      className="relative flex min-w-60 flex-1 flex-col gap-5 overflow-y-auto border-r border-border bg-panel p-3"
    >
      <SchemaList
        {...list}
        onCreate={async (name) => done(await onCreate(name))}
        onRename={async (id, name) => done(await onRename(id, name))}
        onDelete={async (id) => done(await onDelete(id))}
      />
      {onAdd ? <Palette onAdd={onAdd} /> : null}
    </aside>
  );
}
