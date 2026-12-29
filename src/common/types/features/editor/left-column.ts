import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { SchemaOperationResult } from './project-session';

export interface LeftColumnProps {
  schemas: readonly ProjectSchemaEntry[];
  activeId: string | null;
  onSelect(id: string): void;
  onCreate(name: string): Promise<SchemaOperationResult>;
  onRename(id: string, name: string): Promise<SchemaOperationResult>;
  onDelete(id: string): Promise<SchemaOperationResult>;
  /** See `SchemaList`; given only while no schema is open. */
  holdFirst?: () => () => void;
  /** See `SchemaList`. */
  holdOpen?: (newer?: (closing?: true) => void) => () => void;
  /** Palette needs an open sheet; without `onAdd` it is not shown. */
  onAdd?: (type: string) => void;
}
