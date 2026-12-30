import { useState } from 'react';
import type { SharedFilesProviderProps } from '@/common/types/features/editor/screen/frame-alerts';
import type { SharedSchemaFile } from '@/common/types/storage/projects/project';
import { SharedFiles } from './shared-files-context';

/**
 * Lives as long as the project is on the screen: no other message replaces these bars, and a closed
 * one does not come back.
 */
export function SharedFilesProvider({ initial = [], children }: SharedFilesProviderProps) {
  const [files, setFiles] = useState(initial);
  const close = (closed: SharedSchemaFile) =>
    setFiles((all) => all.filter((file) => file !== closed));

  return <SharedFiles value={{ files, close }}>{children}</SharedFiles>;
}
