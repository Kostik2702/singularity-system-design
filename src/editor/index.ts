export { deleteSelection } from './core/commands';
export { createCommandRunner } from './core/command-runner';
export type { DocPart, HistoryScope, PartPatches } from './core/history';
export {
  MERGE_WINDOW_MS,
  createEditorStore,
  scopeIn,
  scopeOf,
  type ContractsBlock,
  type CorruptReason,
  type ContractsPhase,
  type DispatchResult,
  type EditorState,
  type EditorStore,
} from './core/store';
export { EditorProvider, useEditor } from './core/react';
export {
  AUTOSAVE_DELAY_MS,
  createPersistence,
  type Persistence,
  type PersistenceOptions,
  type PersistenceStatus,
} from './persistence';
