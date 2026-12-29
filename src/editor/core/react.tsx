import { createContext, useContext, type ReactNode } from 'react';
import { useStore } from 'zustand';
import type { EditorState, EditorStore } from '../../common/types/editor/store';

const EditorContext = createContext<EditorStore | null>(null);

export function EditorProvider({ store, children }: { store: EditorStore; children: ReactNode }) {
  return <EditorContext.Provider value={store}>{children}</EditorContext.Provider>;
}

/** Subscribes to a slice of the editor state. The selector must return a stable value (no fresh objects). */
export function useEditor<T>(selector: (state: EditorState) => T): T {
  const store = useContext(EditorContext);

  if (store === null) {
    throw new Error('useEditor must be used inside <EditorProvider>');
  }

  return useStore(store, selector);
}
