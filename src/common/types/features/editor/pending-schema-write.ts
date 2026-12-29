import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project, SaveSchemaOptions } from '@/common/types/storage/project';

/** One write of the sheet on its way through the queue. */
export interface PendingSchemaWrite {
  readonly schema: SchemaFile;
  readonly options: SaveSchemaOptions;
  /** The return of the schema is not told: the user asked for this very save. */
  isSilent: boolean;
  /** The project the write was given. */
  given: Project | null;
}
