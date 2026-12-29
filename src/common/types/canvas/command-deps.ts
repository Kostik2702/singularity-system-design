import type { ModelError } from '@/model/ops';
import type { EditorState } from '@/common/types/editor/store';

/**
 * What every gesture handler takes to send a command; they get their collaborators as arguments, so
 * the logic runs without a layout engine (jsdom has none) and without React Flow.
 */
export interface CommandDeps {
  dispatch: EditorState['dispatch'];
  /** The canvas shows the editor state, so a rejected command needs no rollback: it only has to be reported. */
  onRejected: (error: ModelError) => void;
}
