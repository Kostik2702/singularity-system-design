import { createContext } from 'react';
import type { SharedFilesContextValue } from '../../../../common/types/features/editor/frame-alerts';

export const SharedFiles = createContext<SharedFilesContextValue>({
  files: [],
  close: () => {},
});
