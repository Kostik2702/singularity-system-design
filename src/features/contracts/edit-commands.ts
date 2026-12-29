import type { RefObject } from 'react';
import { CONTRACT_COMMAND } from '../../common/constants/editor/contract-command';
import type { ContractCommand } from '../../common/types/editor/contract-commands';
import type { EditActionsContext } from '../../common/types/features/contracts/edit-actions';
import type { ContractEditCommands } from '../../common/types/features/contracts/edit-context';
import type { EdgeContractRef } from '../../common/types/model/contracts/contract';
import type { ContractPath } from '../../common/types/model/contracts/contract-path';
import {
  announceJoined,
  announceMerged,
  contentOf,
  copiesBefore,
  copiesNow,
  dispatchOrAnnounce,
  runCounting,
} from './run-command';

// Команды живут дольше одной отрисовки (поля держат их в ячейках под `memo` и в сбрасывателях черновиков),
// поэтому берут контекст последней фиксации (`latest.current`), а не той отрисовки, в которой созданы.
export function createEditCommands(
  latest: RefObject<EditActionsContext>,
  edgeId: string,
  contractId: string,
): ContractEditCommands {
  const ids = { edgeId, contractId };
  const dispatch = (command: ContractCommand) => dispatchNow(latest.current, command, ids);

  return {
    set: (path, value) =>
      dispatch({ type: CONTRACT_COMMAND.setContractValue, ...ids, path, value }),
    addPart: (path, part) =>
      dispatch({ type: CONTRACT_COMMAND.addContractPart, ...ids, path, part }),
    removePart: (path, partId) =>
      dispatch({ type: CONTRACT_COMMAND.removeContractPart, ...ids, path, partId }),
    movePart: (path, partId, to) =>
      dispatch({ type: CONTRACT_COMMAND.moveContractPart, ...ids, path, partId, to }),
    fixMessage: (path, value) => fixMessage(latest.current, ids, path, value),
  };
}

function dispatchNow(
  now: EditActionsContext,
  command: ContractCommand,
  { edgeId, contractId }: EdgeContractRef,
): void {
  const queueEnd = now.slice.edges.find((edge) => edge.id === edgeId)?.queueEnd ?? null;

  runCounting(now, command, { id: edgeId, queueEnd }, contractId);
}

// Переименование и подстановка описания - одна команда и один шаг истории (SSD-813, FR-1).
function fixMessage(
  now: EditActionsContext,
  ids: EdgeContractRef,
  path: ContractPath,
  value: string,
): void {
  const { edgeId, contractId } = ids;

  now.setJoined(null);
  const before = copiesBefore(now, edgeId, contractId);
  const content = contentOf(now, edgeId, contractId);

  if (!dispatchOrAnnounce(now, { type: CONTRACT_COMMAND.joinQueueMessage, ...ids, path, value })) {
    return;
  }

  if (contentOf(now, edgeId, contractId) !== content) {
    announceJoined(now, contractId);

    return;
  }

  announceMerged(now, before, copiesNow(now, edgeId, contractId), edgeId);
}
