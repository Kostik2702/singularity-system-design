import { createContext, useContext } from 'react';
import type { AppContextValue } from '@/common/types/features/app-context/app-context';

export const AppContext = createContext<AppContextValue | null>(null);

export const AppContextProvider = AppContext.Provider;

export function useAppContext(): AppContextValue {
  const value = useContext(AppContext);

  if (value === null) {
    throw new Error('useAppContext must be used inside AppContextProvider');
  }

  return value;
}

export {
  ProjectOpError,
  errorReason,
  failedPathText,
  failedSaveText,
  projectErrorText,
} from './project-error-text';
export { LazyWindow } from './lazy-window';
export { useHeldKeyGuard } from './held-keys';
export { afterTwoTicks } from './after-two-ticks';
