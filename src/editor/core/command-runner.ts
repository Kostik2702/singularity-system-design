import type { CommandRunner } from '../../common/types/editor/command-runner';
import type { EditorState } from '../../common/types/editor/store';
import type { ModelError } from '../../model/ops';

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
