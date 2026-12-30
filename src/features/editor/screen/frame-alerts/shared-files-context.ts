import { createContext } from 'react';
import type { SharedFilesContextValue } from '@/common/types/features/editor/screen/frame-alerts';

export const SharedFiles = createContext<SharedFilesContextValue>({
  files: [],
  close: () => {},
});
