import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { HeldSchemaRow, SchemaListProps } from './schema-list';

/** The rows that the open name field and the delete question hold. */
export interface HeldRows {
  readonly renaming: HeldSchemaRow | null;
  readonly deleting: HeldSchemaRow | null;
  /** The rows of the list, the held ones among them. */
  readonly rows: readonly ProjectSchemaEntry[];
  setRenaming(row: HeldSchemaRow | null): void;
  setDeleting(row: HeldSchemaRow | null): void;
  closeName(id: string): void;
  renameSchema(id: string, name: string): Promise<boolean>;
  /** The field or the question is closed: a row that only it held leaves, and its focus moves on. */
  release(row: HeldSchemaRow | null, section: HTMLElement | null): void;
}

export type HeldRowsOptions = Pick<SchemaListProps, 'schemas' | 'onRename'>;
