import type { MANIFEST_ENTRY_STATE } from '@/common/constants/storage/manifest-entry-state';
import type { ProjectFile, ProjectSchemaEntry } from '@/common/types/model/schema/project-file';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { StorageAdapter } from './adapter';

export type MissingEntryState = ValueOf<typeof MANIFEST_ENTRY_STATE>;

/** The copy of the project the caller holds, and `project.json` as it lies on disk. */
export interface ManifestCopies {
  manifest: ProjectFile;
  disk: ProjectFile | null;
}

/** Two copies to be merged: the file is there. */
export interface MergedCopies extends ManifestCopies {
  disk: ProjectFile;
}

/** What one merge of a copy with `project.json` on disk holds while the entries the disk lacks are judged. */
export interface EntryMerge {
  readonly adapter: StorageAdapter;
  readonly dir: string;
  /** `project.json` as it was read. */
  readonly disk: ProjectFile;
  /** The list of `mergeDiskEntries`: the root of what is written and kept. */
  readonly merged: ProjectFile;
  /** The entries of the disk, at the start of that list. */
  readonly fromDisk: ProjectSchemaEntry[];
  /** The entries the disk does not have, after them. */
  readonly missing: ProjectSchemaEntry[];
  /** Whether the disk gives a path to a schema. */
  readonly isHeld: (file: string) => boolean;
  written: ProjectSchemaEntry[];
  kept: ProjectSchemaEntry[];
  gone: string[];
  /** The files of the missing entries that are written: no second entry gets one. */
  claimed: Set<string>;
  /** Every name in use: a free name for an entry that stays in memory is none of these. */
  named: Pick<ProjectSchemaEntry, 'file'>[];
}
