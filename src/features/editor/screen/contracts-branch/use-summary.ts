import { useMemo } from 'react';
import { CONTRACTS_PHASE } from '../../../../common/constants/editor/contracts-phase';
import { CONTRACT_ENTRY_KIND } from '../../../../common/constants/model/contract-entry-kind';
import type { ContractsCount } from '../../../../common/types/features/editor/contracts-branch';
import type { ContractsFile } from '../../../../common/types/model/contracts/contracts-file';
import type { ContractSelection } from '../../../../common/types/model/contracts/selection';
import type { SchemaFile } from '../../../../common/types/model/schema/schema';
import { useEditor } from '../../../../editor';
import { CONTRACTS_NS, useTranslation } from '../../../../i18n';
import { chainMessages, contractCount, queueEndOf } from '../../../../model/contracts';

function countedIn(
  schema: SchemaFile,
  contracts: ContractsFile,
  selection: ContractSelection,
): ContractsCount {
  if (selection.kind === CONTRACT_ENTRY_KIND.chain) {
    const { items } = chainMessages(schema, contracts, selection);

    return { count: items.length, isOfMessages: true };
  }

  const edge = schema.edges.find((candidate) => candidate.id === selection.edgeId);

  if (edge === undefined) {
    return { count: 0, isOfMessages: false };
  }

  return { count: contractCount(edge), isOfMessages: queueEndOf(schema, edge) !== null };
}

/** The number the status bar shows: the contracts of the selection, the messages of a queue or of a chain; null while there is nothing to count. */
export function useSummary(selection: ContractSelection, isReady: boolean) {
  const { t } = useTranslation(CONTRACTS_NS, { useSuspense: false });
  const schema = useEditor((state) => state.schema);
  const phase = useEditor((state) => state.contracts);

  return useMemo(() => {
    if (phase.kind !== CONTRACTS_PHASE.ready) {
      return null;
    }

    const { count, isOfMessages } = countedIn(schema, phase.doc, selection);

    if (count === 0 || !isReady) {
      return null;
    }

    return t(isOfMessages ? 'messageCount' : 'count', { count });
  }, [schema, phase, selection, isReady, t]);
}
