export { deleteSelection, type DeleteTarget, type EditorCommand } from './core/commands';
export {
  MERGE_WINDOW_MS,
  createEditorStore,
  type DispatchResult,
  type EditorSelection,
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
