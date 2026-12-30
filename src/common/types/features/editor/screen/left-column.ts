import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { SchemaOperationResult } from '@/common/types/features/editor/session/project-session';

export interface LeftColumnProps {
  schemas: readonly ProjectSchemaEntry[];
  activeId: string | null;
  onSelect(id: string): void;
  onCreate(name: string): Promise<SchemaOperationResult>;
  onRename(id: string, name: string): Promise<SchemaOperationResult>;
  onDelete(id: string): Promise<SchemaOperationResult>;
  /** Given only while no schema is open, see `SchemaList`. */
  holdFirst?: () => () => void;
  holdOpen?: (newer?: (isClosing?: true) => void) => () => void;
  /** The palette needs an open sheet: without `onAdd` it is not shown. */
  onAdd?: (type: string) => void;
}
