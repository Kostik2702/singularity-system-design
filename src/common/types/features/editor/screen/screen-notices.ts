import type { ModelError } from '@/model/ops';
import type { WindowOnlyPart } from '@/common/types/editor/window-only-part';
import type { ForeignFileOwner } from '@/common/types/storage/projects/contracts/contracts';
import type { KeptFile, ProjectError } from '@/common/types/storage/projects/project';
import type { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import type { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';

/**
 * Told by bars of their own, never in `notice`, where any other action or message would replace
 * them.
 */
export type OpeningRemoval = typeof NOTICE_KIND.noteEdgesDropped | typeof NOTICE_KIND.orphanLayout;

/** The text is made at render time, so a language switch applies. */
export type EditorNotice =
  | UnsavedNotice
  | DeletedFileKeptNotice
  | LoadFailureNotice
  | OperationFailureNotice
  | RejectedEditNotice
  | OpeningRemovalNotice
  | DuplicateEdgeNotice
  | SettingsFailureNotice
  | ViewFailedNotice
  | ContractsAsideNotice
  | ContractsStartedOverNotice
  | SheetAsideNotice
  | ReverseBlockedNotice
  | ReverseNewerVersionNotice
  | ReverseUnknownFormNotice;

export type PlainNotice =
  | UnsavedNotice
  | SettingsFailureNotice
  | ViewFailedNotice
  | ReverseNewerVersionNotice
  | ReverseUnknownFormNotice;

export type ContractsNotice =
  ContractsAsideNotice | ContractsStartedOverNotice | ReverseBlockedNotice;

export type EditNotice = RejectedEditNotice | OpeningRemovalNotice | DuplicateEdgeNotice;

export type SchemaNotice =
  DeletedFileKeptNotice | LoadFailureNotice | OperationFailureNotice | SheetAsideNotice;

export interface UnsavedNotice {
  kind: typeof NOTICE_KIND.unsaved;
  windowOnlyPart?: WindowOnlyPart;
}

/** The schema `name` is deleted, and its file was left: it holds another schema, of the project or not. */
export interface DeletedFileKeptNotice extends KeptFile {
  kind: typeof NOTICE_KIND.deletedFileKept;
  name: string;
}

export interface LoadFailureNotice {
  kind: typeof NOTICE_KIND.load;
  name: string;
  error: ProjectError;
}

export interface OperationFailureNotice {
  kind: typeof NOTICE_KIND.create | typeof NOTICE_KIND.rename | typeof NOTICE_KIND.delete;
  error: ProjectError;
}

export interface RejectedEditNotice {
  kind: typeof NOTICE_KIND.rejected;
  error: ModelError;
}

export interface OpeningRemovalNotice {
  kind: OpeningRemoval;
  count: number;
}

export interface DuplicateEdgeNotice {
  kind: typeof NOTICE_KIND.duplicateEdge | typeof NOTICE_KIND.duplicateEdgeRetyped;
  from: string;
  to: string;
  type: string;
}

export interface SettingsFailureNotice {
  kind: typeof NOTICE_KIND.settings;
}

/** The contracts view failed to load or to draw; the screen went back to the schema. */
export interface ViewFailedNotice {
  kind: typeof NOTICE_KIND.viewFailed;
}

/**
 * The contracts file appeared after it was read, was changed outside the app (`isChanged`), held
 * contracts of edges not in the schema (`hasDropped`), wrote a key twice (`hasRepeatedKey`), or was
 * not a file of this schema (`other`): its copy is at `path`. Shown once.
 */
export interface ContractsAsideNotice {
  kind: typeof NOTICE_KIND.contractsAside;
  path: string;
  hasDropped?: true;
  other?: ForeignFileOwner;
  isChanged?: true;
  hasRepeatedKey?: true;
}

/**
 * The sheet of the diagram `name` was written over a version from outside the app, or over one that
 * wrote a key twice (`hasRepeatedKey`): its copy is at `path`. Shown once.
 */
export interface SheetAsideNotice {
  kind: typeof NOTICE_KIND.sheetAside;
  name: string;
  path: string;
  hasRepeatedKey?: true;
}

/** "Start over" of a corrupt or foreign file made its copy at `path`. Shown once. */
export interface ContractsStartedOverNotice {
  kind: typeof NOTICE_KIND.contractsStartedOver;
  path: string;
  other?: Exclude<ForeignFileOwner, typeof SCHEMA_OWNER.unknown>;
}

/** The reversal was refused: the contracts file at `path` could not be read. */
export interface ReverseBlockedNotice {
  kind: typeof NOTICE_KIND.reverseBlocked;
  path: string;
}

export interface ReverseNewerVersionNotice {
  kind: typeof NOTICE_KIND.reverseNewerVersion;
}

export interface ReverseUnknownFormNotice {
  kind: typeof NOTICE_KIND.reverseUnknownForm;
}
