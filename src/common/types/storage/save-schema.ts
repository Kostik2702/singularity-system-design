import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { StorageAdapter } from './adapter';
import type { MovedFileRefusal } from './manifest';
import type { Project, ProjectResult, SaveSchemaOptions } from './project';

/** What one call of `saveSchema` holds, through its repeat. */
export interface SchemaSave {
  readonly adapter: StorageAdapter;
  readonly project: Project;
  readonly schema: SchemaFile;
  readonly options: SaveSchemaOptions | undefined;
  /** Whether this save wrote a file of the schema, in the first run or in the repeat: said with every later failure. */
  wrote: boolean;
  /** `project.json` named another file after a write of this save, or lost the entry together with the file. */
  movedAway: boolean;
  /** The schema was found lost: asked anew by every run. */
  lost: boolean;
  /** The schema file was put where there was none, so its contracts follow: asked anew by every run, as `lost`. */
  filled: boolean;
  /** The file of the schema was left as it lay: asked anew by every run. */
  kept: boolean;
}

/** What one run of a save is given: the place of the entry in memory and what a moved file is told to. */
export interface SaveRun {
  index: number;
  /** The entry of the schema in memory. */
  entry: ProjectSchemaEntry;
  moved: MovedFileRefusal;
}

/** A run that knows which file `project.json` names for the schema now. */
export interface AimedRun extends SaveRun {
  /** The file `project.json` names for the schema, the one of memory when it has no entry there. */
  known: string;
}

/** What the read of `project.json` before the write told. */
export interface DiskAnswer {
  before: ProjectResult<Project['manifest'] | null>;
  /** It had an entry of the schema (`ManifestChange.own.seen`). */
  hasEntry: boolean;
}

/** Where a run stood when its path was given to another schema. */
export interface RetakenTarget extends Pick<SaveTarget, 'known' | 'recordOnly'> {
  path: string;
}

/** Where a run of a save writes, as it was chosen. */
export interface SaveTarget extends AimedRun {
  /** The file to write. */
  file: string;
  /** There is no file of this schema yet. */
  absent: boolean;
  /** The file of the schema lies there and only its entry is to be written. */
  recordOnly: boolean;
  /** `project.json` had an entry of the schema at this read (`ManifestChange.own.seen`). */
  seen: boolean;
}
