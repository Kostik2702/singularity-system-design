import { CONTRACT_ENTRY_KIND } from '../../../../common/constants/model/contract-entry-kind';
import type { ContractsEntryProps } from '../../../../common/types/features/editor/contracts-entry';
import { ChainEntry } from './chain-entry';
import { ContractsHint } from './contracts-hint';
import { EdgeEntry } from './edge-entry';

/**
 * The way into the contracts view for the selection (FR-01, FR-75), or the hint why there is none (FR-04).
 * The entry is one of the few things the schema view knows about the contracts: it reads the index, never the file.
 */
export function ContractsEntry({ entry, blocked = null, onOpen }: ContractsEntryProps) {
  switch (entry.kind) {
    case CONTRACT_ENTRY_KIND.none:
      return null;
    case CONTRACT_ENTRY_KIND.hint:
      return <ContractsHint />;
    case CONTRACT_ENTRY_KIND.chain:
      return <ChainEntry entry={entry} blocked={blocked} onOpen={onOpen} />;
    case CONTRACT_ENTRY_KIND.edge:
      return <EdgeEntry entry={entry} blocked={blocked} onOpen={onOpen} />;
  }
}
