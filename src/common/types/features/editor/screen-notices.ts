import type { ModelError } from '@/model/ops';
import type { ForeignFileOwner } from '@/common/types/storage/contracts';
import type { KeptFile, ProjectError } from '@/common/types/storage/project';
import type { NOTICE_KIND } from '@/common/constants/features/notice-kind';
import type { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';

/**
 * What the opening of a schema took out of it. Told by bars of their own, never in `notice`, where any other action
 * or message would replace it (SSD-186).
 */
export type OpeningRemoval = typeof NOTICE_KIND.noteEdgesDropped | typeof NOTICE_KIND.orphanLayout;

/** A message for the user above the sheet; text is made at render time so a language switch applies. */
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
  | ReverseBlockedNotice
  | ReverseNewerVersionNotice
  | ReverseUnknownFormNotice;

/** A notice whose text needs no data. */
export type PlainNotice =
  | UnsavedNotice
  | SettingsFailureNotice
  | ViewFailedNotice
  | ReverseNewerVersionNotice
  | ReverseUnknownFormNotice;

/** A notice about the contracts file. */
export type ContractsNotice =
  ContractsAsideNotice | ContractsStartedOverNotice | ReverseBlockedNotice;

/** A notice about an edit of the sheet, or about what its opening left out. */
export type EditNotice = RejectedEditNotice | OpeningRemovalNotice | DuplicateEdgeNotice;

/** A notice about an operation on a schema of the project. */
export type SchemaNotice = DeletedFileKeptNotice | LoadFailureNotice | OperationFailureNotice;

export interface UnsavedNotice {
  kind: typeof NOTICE_KIND.unsaved;
}

/** The schema `name` is deleted, and its file was left: it holds another schema of the project (SSD-790). */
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
 * The contracts file appeared after it was read (С-21), or (`dropped`) held contracts of edges that are not in the
 * schema (SSD-893), or (`other`) was not a file of this schema (SSD-968): its copy lies at `path`. Shown once.
 */
export interface ContractsAsideNotice {
  kind: typeof NOTICE_KIND.contractsAside;
  path: string;
  dropped?: true;
  other?: ForeignFileOwner;
}

/** "Start over" of a corrupt or foreign file made its copy at `path` (С-21). Shown once. */
export interface ContractsStartedOverNotice {
  kind: typeof NOTICE_KIND.contractsStartedOver;
  path: string;
  other?: Exclude<ForeignFileOwner, typeof SCHEMA_OWNER.unknown>;
}

/** The reversal of an edge was refused: the contracts file at `path` could not be read (FR-138). */
export interface ReverseBlockedNotice {
  kind: typeof NOTICE_KIND.reverseBlocked;
  path: string;
}

/** The reversal was refused: the contracts file was written by a newer version of the app. */
export interface ReverseNewerVersionNotice {
  kind: typeof NOTICE_KIND.reverseNewerVersion;
}

/** The reversal was refused: the edge has a contract of a form this version does not know. */
export interface ReverseUnknownFormNotice {
  kind: typeof NOTICE_KIND.reverseUnknownForm;
}
