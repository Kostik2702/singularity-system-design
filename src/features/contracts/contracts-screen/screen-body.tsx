import type { ReactNode } from 'react';
import type { ContractsBlock } from '../../../common/types/editor/store';
import type { ContractListEditing } from '../../../common/types/features/contracts/contract-list';
import type {
  ContractsBodyInput,
  ContractsScreenContext,
  ContractsScreenProps,
} from '../../../common/types/features/contracts/contracts-screen';
import type { ContractListModel } from '../../../common/types/features/contracts/rows';
import type { SliceEdge } from '../../../common/types/features/contracts/slice';
import { CONTRACTS_PHASE } from '../../../common/constants/editor/contracts-phase';
import { CONTRACTS_READ_FAILURE } from '../../../common/constants/editor/contracts-read-failure';
import { CONTRACT_LIST_KIND } from '../../../common/constants/features/contract-list-kind';
import { BlockedPanel } from '../blocked-panel';
import { ContractList } from '../contract-list';
import { LoadingPlaceholder } from '../loading-placeholder';
import { detailViewOf } from './detail-view';
import { openRow } from './navigation';
import { addNew, removeRow, rowActionsOf } from './row-actions';
import { retryRead, startOver } from './use-retry';

/** The name of the schema that owns the contracts file, when the block is about another schema. */
function ownerNameOf(
  block: ContractsBlock,
  schemaNameOf: ContractsScreenProps['schemaNameOf'],
): string | undefined {
  const isOfAnotherSchema =
    block.code === CONTRACTS_READ_FAILURE.foreign || block.code === CONTRACTS_READ_FAILURE.conflict;

  return isOfAnotherSchema ? schemaNameOf?.(block.ownerId) : undefined;
}

function blockedPanelOf(input: ContractsBodyInput, block: ContractsBlock): ReactNode {
  const { screen, retryContext, schemaName, schemaNameOf } = input;
  const { retry } = retryContext;

  return (
    <BlockedPanel
      block={block}
      schemaName={schemaName}
      ownerName={ownerNameOf(block, schemaNameOf)}
      retrying={retry.isRetrying}
      startFailed={retry.isStartFailed}
      startRefusal={retry.startRefusal}
      t={screen.t}
      onRetry={() => retryRead(retryContext)}
      onStartOver={() => startOver(retryContext)}
      onExit={screen.onExit}
    />
  );
}

function listEditingOf(screen: ContractsScreenContext): ContractListEditing {
  const { addLabel, filter, view } = screen;

  return {
    actionsOf: (row, group) => rowActionsOf(screen, { row, group }),
    onAdd: () => addNew(screen),
    addLabel,
    onDeleteRow: (row) => removeRow(screen, row),
    filter,
    onFilter: (text) => view.setFilterState({ key: view.selectedKey, text }),
    total: view.total,
  };
}

function listViewOf(
  screen: ContractsScreenContext,
  listing: ContractListModel,
  first: SliceEdge,
): ReactNode {
  const { t, slice, canEdit, visible, onSelectionChange } = screen;

  return (
    <ContractList
      model={visible ?? listing}
      edges={slice.edges}
      first={first}
      queueName={slice.queue?.name ?? ''}
      t={t}
      onOpen={(row) => openRow(screen, row)}
      onOpenEdge={(edgeId) => onSelectionChange({ kind: CONTRACT_LIST_KIND.edge, edgeId })}
      edit={canEdit ? listEditingOf(screen) : undefined}
    />
  );
}

/** What stands under the row of actions: the panel of a block, the placeholder, a contract or the list. */
export function bodyOf(input: ContractsBodyInput): ReactNode {
  const { screen, retryContext } = input;
  const { phase } = screen;
  const { retry } = retryContext;
  const { isLoaded, row, listing } = screen.view;
  const block = retry.shownBlock;

  if (phase === CONTRACTS_PHASE.blocked || (retry.isRetrying && block !== null)) {
    return block === null ? null : blockedPanelOf(input, block);
  }

  if (phase !== CONTRACTS_PHASE.ready) {
    return <LoadingPlaceholder t={screen.t} />;
  }

  const [first] = screen.slice.edges;

  if (!isLoaded || first === undefined) {
    return null;
  }

  if (row !== undefined) {
    return detailViewOf(screen, row);
  }

  return listing === null ? null : listViewOf(screen, listing, first);
}
