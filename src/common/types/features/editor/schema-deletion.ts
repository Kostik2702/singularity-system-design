import type { RefObject } from 'react';
import type { SchemaListProps } from './schema-list';
import type { ProjectSchemaEntry } from '../../model/schema/project-file';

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
