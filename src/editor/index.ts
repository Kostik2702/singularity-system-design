export { deleteSelection, type DeleteTarget, type EditorCommand } from './core/commands';
export {
  HISTORY_LIMIT,
  MERGE_WINDOW_MS,
  createEditorStore,
  type DispatchResult,
  type EditorSelection,
  type EditorState,
  type EditorStore,
  type EditorStoreOptions,
} from './core/store';
export { EditorProvider, useEditor } from './core/react';
export {
  AUTOSAVE_DELAY_MS,
  createPersistence,
  type Persistence,
  type PersistenceOptions,
  type PersistenceStatus,
} from './persistence';
