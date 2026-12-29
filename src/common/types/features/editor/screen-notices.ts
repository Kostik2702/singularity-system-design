import type { ModelError } from '../../../../model/ops';
import type { ForeignFileOwner } from '../../storage/contracts';
import type { KeptFile, ProjectError } from '../../storage/project';

/**
 * What the opening of a schema took out of it. Told by bars of their own, never in `notice`, where any other action
 * or message would replace it (SSD-186).
 */
export type OpeningRemoval = 'noteEdgesDropped' | 'orphanLayout';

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

export interface UnsavedNotice {
  kind: 'unsaved';
}

/** The schema `name` is deleted, and its file was left: it holds another schema of the project (SSD-790). */
export interface DeletedFileKeptNotice extends KeptFile {
  kind: 'deletedFileKept';
  name: string;
}

export interface LoadFailureNotice {
  kind: 'load';
  name: string;
  error: ProjectError;
}

export interface OperationFailureNotice {
  kind: 'create' | 'rename' | 'delete';
  error: ProjectError;
}

export interface RejectedEditNotice {
  kind: 'rejected';
  error: ModelError;
}

export interface OpeningRemovalNotice {
  kind: OpeningRemoval;
  count: number;
}

export interface DuplicateEdgeNotice {
  kind: 'duplicateEdge' | 'duplicateEdgeRetyped';
  from: string;
  to: string;
  type: string;
}

export interface SettingsFailureNotice {
  kind: 'settings';
}

/** The contracts view failed to load or to draw; the screen went back to the schema. */
export interface ViewFailedNotice {
  kind: 'viewFailed';
}

/**
 * The contracts file appeared after it was read (С-21), or (`dropped`) held contracts of edges that are not in the
 * schema (SSD-893), or (`other`) was not a file of this schema (SSD-968): its copy lies at `path`. Shown once.
 */
export interface ContractsAsideNotice {
  kind: 'contractsAside';
  path: string;
  dropped?: true;
  other?: ForeignFileOwner;
}

/** "Start over" of a corrupt or foreign file made its copy at `path` (С-21). Shown once. */
export interface ContractsStartedOverNotice {
  kind: 'contractsStartedOver';
  path: string;
  other?: Exclude<ForeignFileOwner, 'unknown'>;
}

/** The reversal of an edge was refused: the contracts file at `path` could not be read (FR-138). */
export interface ReverseBlockedNotice {
  kind: 'reverseBlocked';
  path: string;
}

/** The reversal was refused: the contracts file was written by a newer version of the app. */
export interface ReverseNewerVersionNotice {
  kind: 'reverseNewerVersion';
}

/** The reversal was refused: the edge has a contract of a form this version does not know. */
export interface ReverseUnknownFormNotice {
  kind: 'reverseUnknownForm';
}
