import type { StoreApi } from 'zustand/vanilla';
import type { ReactNode } from 'react';
import type { ModelError } from '@/model/ops';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { CONTRACTS_CORRUPT_REASON } from '@/common/constants/editor/contracts-corrupt-reason';
import type { CONTRACTS_READ_FAILURE } from '@/common/constants/editor/contracts-read-failure';
import type { DOC_PART } from '@/common/constants/model/doc-part';
import type { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import type { CONTRACTS_LOAD_RESULT } from '@/common/constants/editor/contracts-load-result';
import type { DocPart } from './doc-part';
import type { EditorCommand, DispatchOptions } from './editor-command';
import type { EditorSelection } from './editor-selection';
import type { HistoryScope } from './history';
import type { ReadyContractsPhase } from './ready-contracts-phase';

export type DispatchResult = DispatchAccepted | DispatchRefused;

export interface DispatchAccepted {
  ok: true;
}

export interface DispatchRefused {
  ok: false;
  error: ModelError;
}

/** What is wrong with a damaged contracts file: invalid JSON (line) or a wrong shape (place; empty for the root). */
export type ContractsCorruptReason = ContractsInvalidJson | ContractsWrongShape;

export interface ContractsInvalidJson {
  kind: typeof CONTRACTS_CORRUPT_REASON.json;
  line: number;
}

export interface ContractsWrongShape {
  kind: typeof CONTRACTS_CORRUPT_REASON.shape;
  at: string;
}

/** Why the contracts document could not be used; `io` also carries `schema_not_found` and `unsafe_path` in `detail`. */
export type ContractsBlock =
  | UnreadableContractsBlock
  | CorruptContractsBlock
  | ForeignContractsBlock
  | MissingContractsBlock
  | ConflictingContractsBlock;

export interface UnreadableContractsBlock {
  code: typeof CONTRACTS_READ_FAILURE.newerVersion | typeof CONTRACTS_READ_FAILURE.io;
  path: string;
  detail?: string;
}

/** `reason` is absent when the format error gives nothing the panel could name. */
export interface CorruptContractsBlock {
  code: typeof CONTRACTS_READ_FAILURE.corrupt;
  path: string;
  reason?: ContractsCorruptReason;
}

export interface ForeignContractsBlock {
  code: typeof CONTRACTS_READ_FAILURE.foreign;
  path: string;
  ownerId: string;
}

export interface MissingContractsBlock {
  code: typeof CONTRACTS_READ_FAILURE.missing;
  path: string;
  expected: number;
}

/**
 * The path of the contracts file is taken by the file of another schema. With `clash` the path is the contracts file
 * of that schema (two entries, one file): `ownerFile` is then always set - the schema file of the owner.
 */
export interface ConflictingContractsBlock {
  code: typeof CONTRACTS_READ_FAILURE.conflict;
  path: string;
  ownerId: string;
  clash?: typeof DOC_PART.contracts;
  ownerFile?: string;
}

/** The contracts document is in memory only in `ready`; the other phases hold none. */
export type ContractsPhase =
  UnloadedContractsPhase | LoadingContractsPhase | ReadyContractsPhase | BlockedContractsPhase;

export interface UnloadedContractsPhase {
  kind: typeof CONTRACTS_PHASE.unloaded;
}

export interface LoadingContractsPhase {
  kind: typeof CONTRACTS_PHASE.loading;
}

export interface BlockedContractsPhase {
  kind: typeof CONTRACTS_PHASE.blocked;
  block: ContractsBlock;
}

export type ContractsLoadResult =
  LoadedContractsResult | AbsentContractsResult | BlockedContractsPhase;

export interface LoadedContractsResult {
  kind: typeof CONTRACTS_LOAD_RESULT.doc;
  doc: ContractsFile;
}

export interface AbsentContractsResult {
  kind: typeof CONTRACTS_LOAD_RESULT.absent;
  path: string;
}

export interface EditorState {
  /** Immutable: every change produces a new object, unchanged parts keep their references. */
  schema: SchemaFile;
  selection: EditorSelection;
  /** The contracts document and its load phase; the schema commands never change it. */
  contracts: ContractsPhase;
  canUndo: boolean;
  canRedo: boolean;
  isDirty: boolean;
  hasUnsavedSchema: boolean;
  hasUnsavedContracts: boolean;
  /** The revision of the sheet differs from the saved one: unlike the two above, no mark of the writer counts. */
  hasUnsavedSchemaEdit: boolean;
  /**
   * A reversal step lies between the saved and current state of a part: the writer writes the contracts
   * first, the schema only after that succeeds. Read from the history, so an undo to the saved state
   * clears it.
   */
  hasUnsavedLink: boolean;
  /** The saved states of the contracts and of the schema lie on different sides of a reversal step. */
  hasHalfSavedLink: boolean;
  /** What the last step of the history touches (what `undo` would undo); null when there is none. */
  undoScope: HistoryScope | null;
  redoScope: HistoryScope | null;
  /**
   * The history stamp of the part: a change takes a new one, an undo returns the earlier one. Edits
   * outside the history (index reconciliation, orphans) do not change it.
   */
  schemaRevision: number;
  contractsRevision: number;
  /** Grows by one on every `replaceSchema` and only there: unequal reads mean the schema was replaced between them. */
  schemaEpoch: number;
  dispatch: (command: EditorCommand, options?: DispatchOptions) => DispatchResult;
  undo: () => void;
  redo: () => void;
  /** The ids of the edges the schema has had in this session: a live set that only grows. */
  knownEdges: () => ReadonlySet<string>;
  /** Ids absent from the schema are dropped. */
  select: (selection: EditorSelection) => void;
  /**
   * `unloaded` | `blocked` → `loading`; returns the token of this load. In another phase nothing changes (the current
   * token).
   */
  beginContractsLoad: () => number;
  /**
   * `loading` → `unloaded` and the token grows, so the late result of this load is skipped; in another phase
   * nothing.
   */
  cancelContractsLoad: () => void;
  /**
   * `loading` → `ready`: drops the records of edges the session never had and reconciles the index, both
   * outside the history. `absent` while the index promises contracts → `blocked` `missing`. A stale token
   * or another phase changes nothing. See `docs/code/core-types.md`.
   */
  settleContractsLoad: (token: number, result: ContractsLoadResult) => void;
  /**
   * `ready` → `unloaded` when no history step touches the contracts and the part is saved. Call it only
   * after `persistence.hasSettledContracts()`: the store does not see an unfinished write.
   * See `docs/code/core-types.md`.
   */
  releaseContracts: () => boolean;
  /** The part of the document that was written; without `part` — the schema (the callers that know no contracts). */
  markSaved: (part?: DocPart) => void;
  /** The reversal steps applied now: the writer takes it before a write and gives it back to `markLinkedWritten`. */
  linkedMark: () => ReadonlySet<number>;
  /**
   * The file of `part` holds the reversal steps of `mark` while the part is not marked saved: moves
   * `hasUnsavedLink` and `hasHalfSavedLink` to what the disk holds, not the dirty flags.
   * See docs/code/core-types.md.
   */
  markLinkedWritten: (part: DocPart, mark: ReadonlySet<number>, hasRecordFailed?: boolean) => void;
  /**
   * The schema must be JUST READ FROM DISK: persistence takes the disk as equal to it and will not
   * write it back when `schemaEpoch` grows. Resets history, selection, dirty flags and contracts.
   * See docs/code/core-types.md.
   */
  replaceSchema: (schema: SchemaFile) => void;
}

export type EditorStore = StoreApi<EditorState>;

export interface EditorStoreOptions {
  /** Clock for edit merging, ms. Defaults to `Date.now`. */
  now?: () => number;
}

export interface EditorProviderProps {
  store: EditorStore;
  children: ReactNode;
}

/** The documents a step of the store has changed; an absent one stays as it is. */
export type ChangedDocuments = Partial<Pick<EditorState, 'schema' | 'contracts'>>;
