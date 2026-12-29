import type {
  SessionContractsOptions,
  SessionContractsParts,
} from '@/common/types/features/editor/session-contracts';
import type { SessionContractsContext } from '@/common/types/features/editor/session-contracts-context';
import { CONTRACTS_OWNERSHIP } from '@/common/constants/storage/contracts-ownership';
// First, so the contract commands of the store are registered before the document of this chunk can
// be `ready`.
import '@/editor/core/contract-commands';
import { readForExport } from '@/features/editor/session-contracts/load';
import { startContractsOver } from '@/features/editor/session-contracts/start-over';
import { enterView, leaveView, runWithContracts } from '@/features/editor/session-contracts/view';
import { writeContractsPart } from '@/features/editor/session-contracts/write';

export function createSessionContracts(options: SessionContractsOptions): SessionContractsParts {
  const { storage, queue, store, schemaId, contractsSettled, isCurrent, onAside } = options;
  const context: SessionContractsContext = {
    storage,
    queue,
    store,
    schemaId,
    contractsSettled,
    isCurrent,
    onAside,
    base: { kind: CONTRACTS_OWNERSHIP.ours },
    told: undefined,
    active: null,
    loading: null,
    starting: false,
    inView: false,
    loaders: 0,
    releaseWhenSettled: false,
    unwatch: null,
    pendingAside: null,
    watched: null,
  };
  const enter = () => enterView(context);

  return {
    contracts: {
      enter,
      leave: () => leaveView(context),
      retry: enter,
      startOver: (refused) => startContractsOver(context, refused),
      readForExport: () => readForExport(context),
      withContracts: (run) => runWithContracts(context, run),
    },
    write: (doc, untouched, keep) =>
      writeContractsPart(context, { doc, isUntouched: untouched, isKept: keep }),
  };
}
