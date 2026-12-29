import type { EditorCommand, DispatchOptions } from './editor-command';

/** Sends the command; false when the editor rejected it (and `onRejected` has been told). */
export type CommandRunner = (command: EditorCommand, options?: DispatchOptions) => boolean;
