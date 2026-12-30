import type { EditorStore } from '@/common/types/editor/store';
import type * as editor from '@/editor';

export const probe: { store: EditorStore | null } = { store: null };

/** The module of the editor with a provider that leaves its store in `probe`. */
export function probedEditor(original: typeof editor) {
  return {
    ...original,
    EditorProvider: (props: Parameters<typeof original.EditorProvider>[0]) => {
      probe.store = props.store;

      return original.EditorProvider(props);
    },
  };
}
