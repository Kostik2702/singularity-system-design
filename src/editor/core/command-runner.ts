import type { ModelError } from '../../model/ops';
import type { DispatchOptions, EditorCommand } from '../../common/types/editor/editor-command';
import type { EditorState } from './store';

/** Sends the command; false when the editor rejected it (and `onRejected` has been told). */
export type CommandRunner = (command: EditorCommand, options?: DispatchOptions) => boolean;

/**
 * "Send the command and report a refusal" in one place. Without `options` the editor is called with
 * the command alone, so a caller that has no options does not hand it an `undefined` one.
 */
export function createCommandRunner(
  dispatch: EditorState['dispatch'],
  onRejected: (error: ModelError) => void,
): CommandRunner {
  return (command, options) => {
    const result = options === undefined ? dispatch(command) : dispatch(command, options);

    if (!result.ok) {
      onRejected(result.error);
    }

    return result.ok;
  };
}
