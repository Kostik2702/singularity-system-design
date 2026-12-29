import type { EditorSelection } from '../editor/editor-selection';

export interface SelectionDeps {
  /** Must return the selection as it is now: a click reports its node and edge changes one after the other. */
  getSelection: () => EditorSelection;
  select: (selection: EditorSelection) => void;
}
