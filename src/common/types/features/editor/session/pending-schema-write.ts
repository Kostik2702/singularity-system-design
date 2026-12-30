import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project, SaveSchemaOptions } from '@/common/types/storage/projects/project';

export interface PendingSchemaWrite {
  readonly schema: SchemaFile;
  readonly options: SaveSchemaOptions;
  /** The return of the schema is not announced: the user asked for this very save. */
  isSilent: boolean;
  /** The project the write was given. */
  given: Project | null;
}
