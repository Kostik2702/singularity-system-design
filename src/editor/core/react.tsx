import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import type { EditorState, EditorStore, EditorProviderProps } from '@/common/types/editor/store';

const EditorContext = createContext<EditorStore | null>(null);

export function EditorProvider({ store, children }: EditorProviderProps) {
  return <EditorContext.Provider value={store}>{children}</EditorContext.Provider>;
}

/** The selector must return a stable value: no fresh objects. */
export function useEditor<Selected>(selector: (state: EditorState) => Selected): Selected {
  const store = useContext(EditorContext);

  if (store === null) {
    throw new Error('useEditor must be used inside <EditorProvider>');
  }

  return useStore(store, selector);
}
