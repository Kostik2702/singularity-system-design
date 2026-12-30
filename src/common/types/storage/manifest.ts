import type { ProjectFile, ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { Project, ProjectResult, ProjectOpenResult } from './project';

/** The entries of `project.json` that name one file, in its order. */
export type SameFileEntries = [ProjectSchemaEntry, ...ProjectSchemaEntry[]];

export type ManifestRead = ProjectResult<ProjectFile> & Pick<ProjectOpenResult, 'shared'>;

/**
 * Told the `file` an operation wrote to when `project.json` by now names another for its entry, or has
 * lost that entry together with the file: the refusal of the write. Also when what it wrote is gone
 * before the entry comes back (`own.stillThere`).
 */
export type MovedFileRefusal = (wrote: string) => ProjectResult<never>;

export interface ManifestChange {
  /**
   * The entry the operation works with. While `project.json` has it, its `file` and the fields `sets` does not name
   * come from the disk. An entry that is new or gone from the disk is written as `manifest` has it, unless `moved`
   * says otherwise.
   */
  own?: ManifestOwnEntry;
  /** The entry the operation deletes: it is not brought back. */
  removedId?: string;
  /**
   * Told the `file` of the deleted entry as `project.json` has it, `null` when it has no such entry, before the write.
   * Not called without `project.json`.
   */
  onRemoved?: (file: string | null) => void;
  /**
   * The `project.json` just read (`disk`) gives the file of the own entry to another schema: the new
   * file for that entry, or the refusal of the write.
   */
  onTaken?: (disk: ProjectFile) => Promise<ProjectResult<string>>;
}

/** The entries `mergeDiskEntries` does not take as they come: the deleted one and that of the operation. */
export type EntryChange = Pick<ManifestChange, 'removedId' | 'own'>;

/** `ManifestChange.own`: a `moved` comes with `hasSeenEntry`, or neither is there. */
export type ManifestOwnEntry = ManifestOwnEntryFields &
  (ManifestOwnEntryUnwatched | ManifestOwnEntryWatched);

export interface ManifestOwnEntryFields {
  id: string;
  sets?: readonly ('name' | 'updatedAt')[];
  /**
   * The operation writes the schema file alone, one that exists: its path is taken only when another
   * entry holds that very path, whoever holds its contracts path.
   */
  isFileAlone?: true;
}

export interface ManifestOwnEntryUnwatched {
  moved?: undefined;
  hasSeenEntry?: undefined;
}

export interface ManifestOwnEntryWatched {
  /**
   * The `project.json` just read names another `file` for this entry than the copy does; or it has lost the
   * entry that `hasSeenEntry` says it had, its path is not given to another (that is `onTaken`) and its file is gone or
   * another's. Nothing is written.
   */
  moved: (wrote: string, named?: string) => ReturnType<MovedFileRefusal>;
  /**
   * The first read of `project.json` in this run of the operation had the entry: only then is the file of
   * an entry lost since looked at.
   */
  hasSeenEntry: boolean;
  /**
   * Asked only when the entry is about to come back, whatever `hasSeenEntry` says: whether what the operation
   * wrote beside the schema still lies there. No is `moved`, and nothing is written.
   */
  stillThere?: () => Promise<boolean>;
}

/** `written` goes to `project.json`; `kept` is the manifest the caller goes on with. */
export interface ManifestMerge {
  written: ProjectFile;
  kept: ProjectFile;
  restored: string[];
  gone: string[];
}

/** The result of an operation on the project and, when it was run once more, of the first run. */
export interface RepeatedRun<Result> {
  result: Result;
  first?: Result;
}

export interface RepeatSteps<Outcome> {
  run: (moved: MovedFileRefusal) => Promise<Outcome>;
  /** The project of a run that passed, `null` for one that failed. */
  done: (result: Outcome) => Project | null;
}
