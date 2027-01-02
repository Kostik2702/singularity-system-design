import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project, SaveSchemaOptions } from '@/common/types/storage/projects/project';
import type { SheetMemory } from './sheet-memory';

export interface SchemaWriteRequest {
  schema: SchemaFile;
  memory: SheetMemory;
  shouldWriteOnlyMissing?: true;
}

export interface PendingSchemaWrite {
  readonly memory: SheetMemory;
  /** The name the sheet is written with; set once the write reaches its turn. */
  name: string;
  readonly schema: SchemaFile;
  readonly options: SaveSchemaOptions;
  /** The return of the schema is not announced: the user asked for this very save. */
  isSilent: boolean;
  /** The project the write was given. */
  given: Project | null;
}
