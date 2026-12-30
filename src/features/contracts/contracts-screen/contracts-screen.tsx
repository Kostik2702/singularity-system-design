import type { ReactElement } from 'react';
import type { ContractsScreenFullProps } from '@/common/types/features/contracts/contracts-screen';
import { CONTRACTS_LEVEL } from '@/common/constants/features/contracts-level';
import { useHeldEnterGuard } from '@/features/contracts/held-enter';
import { LoadedScreen } from './loaded-screen';
import { useIsNamespaceReady } from './use-namespace';

export function ContractsScreen(props: ContractsScreenFullProps): ReactElement {
  const isReady = useIsNamespaceReady();

  useHeldEnterGuard();

  // No text: `contracts.loading` is in the namespace that is not loaded yet,
  // and the place stays empty for the first `PLACEHOLDER_DELAY_MS` anyway.
  if (!isReady) {
    return (
      <>
        {props.renderFrame({
          trail: [],
          level: CONTRACTS_LEVEL.list,
          content: (
            <div
              data-testid="contracts-pending"
              aria-busy="true"
              className="min-h-0 flex-1 bg-canvas"
            />
          ),
        })}
      </>
    );
  }

  return <LoadedScreen {...props} />;
}
