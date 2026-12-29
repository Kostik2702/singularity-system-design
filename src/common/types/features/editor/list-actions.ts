import type { RefObject } from 'react';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { HeldRows } from './held-rows';
import type { NewSchema } from './new-schema';
import type { HeldSchemaRow, SchemaListProps } from './schema-list';

export interface ListActionsOptions extends Pick<SchemaListProps, 'onDelete'> {
  readonly held: HeldRows;
  readonly creation: NewSchema;
  readonly section: RefObject<HTMLElement | null>;
}

/** What the buttons of the list, its name field and the delete question do. */
export interface ListActions {
  startRename(row: HeldSchemaRow): void;
  startDelete(row: HeldSchemaRow): void;
  cancelRename(id: string): void;
  confirmDelete(entry: ProjectSchemaEntry): void;
  closeDelete(): void;
}
