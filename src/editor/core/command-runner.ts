import type { CommandRunner } from '@/common/types/editor/command-runner';
import type { EditorState } from '@/common/types/editor/store';
import type { ModelError } from '@/model/ops';

/** Without `options` the editor gets the command alone and not an extra `undefined`. */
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
