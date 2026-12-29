import type { RefObject } from 'react';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { SchemaListProps } from './schema-list';

/** A confirmed deletion of one schema of the list. */
export interface SchemaDeletion extends Pick<SchemaListProps, 'onDelete'> {
  entry: ProjectSchemaEntry;
  rows: readonly ProjectSchemaEntry[];
  section: RefObject<HTMLElement | null>;
}

export interface FocusAfterDeletion extends Pick<SchemaDeletion, 'section'> {
  hasPressed: boolean;
  isScreenAlive: (() => boolean) | null;
  ids: readonly string[];
}
