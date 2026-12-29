import type { ProjectFile, ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { Project, ProjectResult, ProjectOpenResult } from './project';

/** The entries of `project.json` that name one file, in its order. */
export type SameFileEntries = [ProjectSchemaEntry, ...ProjectSchemaEntry[]];

export type ManifestRead = ProjectResult<ProjectFile> & Pick<ProjectOpenResult, 'shared'>;

/**
 * Told the `file` an operation wrote to when `project.json` by now names another for its entry, or has lost the entry
 * it had at the first read together with the file: the refusal of its write (FR-19). Also when what it wrote is gone
 * before the entry comes back (`own.stillThere`, FR-22).
 */
export type MovedFileRefusal = (wrote: string) => ProjectResult<never>;

/** What the operation that writes `project.json` did to the copy of the project it was given. */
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
   * The `project.json` just read (`disk`) gives the file of the own entry to another schema: the new file for that
   * entry, or the refusal of the write (FR-16).
   */
  onTaken?: (disk: ProjectFile) => Promise<ProjectResult<string>>;
}

/** `ManifestChange.own`: a `moved` comes with `seen`, or neither is there. */
export type ManifestOwnEntry = ManifestOwnEntryFields &
  (ManifestOwnEntryUnwatched | ManifestOwnEntryWatched);

export interface ManifestOwnEntryFields {
  id: string;
  sets?: readonly ('name' | 'updatedAt')[];
  /**
   * The operation writes the schema file alone, one that exists: its path is taken only when another entry holds
   * that very path, whoever holds its contracts path (G-54).
   */
  fileAlone?: true;
}

export interface ManifestOwnEntryUnwatched {
  moved?: undefined;
  seen?: undefined;
}

export interface ManifestOwnEntryWatched {
  /**
   * The `project.json` just read names another `file` for this entry than the copy does; or it has lost the
   * entry that `seen` says it had, its path is not given to another (that is `onTaken`) and its file is gone or
   * another's. Nothing is written.
   */
  moved: (wrote: string, named?: string) => ReturnType<MovedFileRefusal>;
  /**
   * The first read of `project.json` in this run of the operation had the entry: only then is the file of an
   * entry lost since looked at (G-57).
   */
  seen: boolean;
  /**
   * Asked only when the entry is about to come back, whatever `seen` says: whether what the operation wrote
   * beside the schema still lies there (FR-21). No is `moved`, and nothing is written.
   */
  stillThere?: () => Promise<boolean>;
}

/** What `project.json` is to be and to stay after the merge of a copy with the file on disk. */
export interface ManifestMerge {
  written: ProjectFile;
  kept: ProjectFile;
  restored: string[];
  gone: string[];
}

/** The result of an operation on the project and, when it was run once more, of the first run. */
export interface RepeatedRun<R> {
  result: R;
  first?: R;
}

/** An operation that may be run once more, and what tells that it passed. */
export interface RepeatSteps<Outcome> {
  run: (moved: MovedFileRefusal) => Promise<Outcome>;
  /** The project of a run that passed, `null` for one that failed. */
  done: (result: Outcome) => Project | null;
}
