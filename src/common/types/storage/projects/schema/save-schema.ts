import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { MovedFileRefusal } from '@/common/types/storage/projects/manifest';
import type {
  Project,
  ProjectResult,
  SaveSchemaOptions,
} from '@/common/types/storage/projects/project';
import type { SheetWatch } from '@/common/types/storage/projects/schema/sheet';

/** What one call of `saveSchema` holds, through its repeat. */
export interface SchemaSave {
  readonly adapter: StorageAdapter;
  readonly project: Project;
  readonly schema: SchemaFile;
  readonly options: SaveSchemaOptions | undefined;
  /** Whether this save wrote a file of the schema, in the first run or in the repeat: said with every later failure. */
  hasWritten: boolean;
  /** `project.json` named another file after a write of this save, or lost the entry together with the file. */
  isMovedAway: boolean;
  /** The schema was found lost: asked anew by every run. */
  isLost: boolean;
  /** The schema file was put where there was none, so its contracts follow: asked anew by every run, as `isLost`. */
  isFilled: boolean;
  /** The file of the schema was left as it lay: asked anew by every run. */
  isKept: boolean;
  /** `null` without `options.known`: the sheet is not compared with anything. */
  readonly watch: SheetWatch | null;
}

export interface SaveRun {
  index: number;
  /** The entry of the schema in memory. */
  entry: ProjectSchemaEntry;
  moved: MovedFileRefusal;
}

export interface AimedRun extends SaveRun {
  /** The file `project.json` names for the schema, the one of memory when it has no entry there. */
  known: string;
}

export interface DiskAnswer {
  before: ProjectResult<Project['manifest'] | null>;
  /** It had an entry of the schema (`ManifestChange.own.hasSeenEntry`). */
  hasEntry: boolean;
}

/** Where a run stood when its path was given to another schema. */
export interface RetakenTarget extends Pick<SaveTarget, 'known' | 'isRecordOnly'> {
  path: string;
}

export interface SaveTarget extends AimedRun {
  file: string;
  /** There is no file of this schema yet. */
  isAbsent: boolean;
  /** What was read at `file`, `null` without a file. */
  lying: Uint8Array | null;
  /** The file of the schema lies there and only its entry is to be written. */
  isRecordOnly: boolean;
  /** `project.json` had an entry of the schema at this read (`ManifestChange.own.hasSeenEntry`). */
  hasSeenEntry: boolean;
}
