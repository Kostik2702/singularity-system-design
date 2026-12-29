import { useEffect, useState } from 'react';
import type { BootState, AppProps } from '@/common/types/app/app';
import { LOAD_STATUS } from '@/common/constants/features/load-status';
import { boot } from '@/app/boot';
import { takeOpenProject } from '@/app/page-restart';
import { loadPlatform } from '@/app/platform';
import { ErrorPanel } from '@/app/screen-boundary';
import { AppShell } from './app-shell';
import { Loading } from './loading';

export function App({ platform = loadPlatform }: AppProps) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<BootState>({ status: LOAD_STATUS.loading });

  useEffect(() => {
    let isCancelled = false;

    boot(platform).then(
      (result) => {
        // Taken only by the run that reaches the screen: a failed start and StrictMode's cancelled
        // run leave the record for the next one.
        if (!isCancelled) {
          setState({ status: LOAD_STATUS.ready, result, crashedDir: takeOpenProject() });
        }
      },
      (error: unknown) => {
        console.error('Startup failed', error);

        if (!isCancelled) {
          setState({ status: LOAD_STATUS.failed });
        }
      },
    );

    return () => {
      isCancelled = true;
    };
  }, [platform, attempt]);

  function handleRetry() {
    setState({ status: LOAD_STATUS.loading });
    setAttempt((count) => count + 1);
  }

  if (state.status === LOAD_STATUS.loading) {
    return <Loading />;
  }

  if (state.status === LOAD_STATUS.failed) {
    return <ErrorPanel onRetry={handleRetry} />;
  }

  return <AppShell result={state.result} leftOpen={state.crashedDir} />;
}
