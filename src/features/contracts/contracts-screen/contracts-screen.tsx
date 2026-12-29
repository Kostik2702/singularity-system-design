import type { ReactElement } from 'react';
import type { ContractsScreenFullProps } from '@/common/types/features/contracts/contracts-screen';
import { CONTRACTS_LEVEL } from '@/common/constants/features/contracts-level';
import { useHeldEnterGuard } from '@/features/contracts/held-enter';
import { LoadedScreen } from './loaded-screen';
import { useNamespace } from './use-namespace';

/** Вид контрактов (7.6): ленивая точка входа; строки читаются после загрузки пространства `contracts`. */
export function ContractsScreen(props: ContractsScreenFullProps): ReactElement {
  const isReady = useNamespace();

  useHeldEnterGuard();

  // Без текста: ключ `contracts.loading` лежит в ещё не загруженном пространстве, а первые 150 мс место пустое (ux.md:208).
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
