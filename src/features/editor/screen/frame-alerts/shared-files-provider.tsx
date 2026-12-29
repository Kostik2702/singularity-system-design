import { useState } from 'react';
import type { SharedFilesProviderProps } from '../../../../common/types/features/editor/frame-alerts';
import type { SharedSchemaFile } from '../../../../common/types/storage/project';
import { SharedFiles } from './shared-files-context';

/**
 * Keeps what `openProject` told about shared schema files while the project is on the screen, whatever is open in
 * it: no other message replaces these bars, and a closed one does not come back (SSD-796).
 */
export function SharedFilesProvider({ initial = [], children }: SharedFilesProviderProps) {
  const [files, setFiles] = useState(initial);
  const close = (closed: SharedSchemaFile) =>
    setFiles((all) => all.filter((file) => file !== closed));

  return <SharedFiles value={{ files, close }}>{children}</SharedFiles>;
}
