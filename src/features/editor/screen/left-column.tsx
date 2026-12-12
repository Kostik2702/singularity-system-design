import type { ReactNode } from 'react';
import { useTranslation } from '../../../i18n';
import type { ProjectSchemaEntry } from '../../../model';
import { Palette, SchemaList } from '../left-panel';

export interface LeftColumnProps {
  schemas: readonly ProjectSchemaEntry[];
  activeId: string | null;
  onSelect(id: string): void;
  onCreate(name: string): void;
  onRename(id: string, name: string): void;
  onDelete(id: string): void;
  /** Palette needs an open sheet; without `onAdd` it is not shown. */
  onAdd?: (type: string) => void;
}

export function LeftColumn({ onAdd, ...list }: LeftColumnProps): ReactNode {
  const { t } = useTranslation();
  return (
    <aside
      aria-label={t('editor.left.diagramsLabel')}
      className="flex min-w-60 flex-1 flex-col gap-5 overflow-y-auto border-r border-border bg-panel p-3"
    >
      <SchemaList {...list} />
      {onAdd ? <Palette onAdd={onAdd} /> : null}
    </aside>
  );
}
