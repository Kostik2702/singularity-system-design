import { CONTRACT_ENTRY_KIND } from '@/common/constants/model/contracts/contract-entry-kind';
import type { ContractsEntryProps } from '@/common/types/features/editor/inspector/contracts-entry';
import { ChainEntry } from './chain-entry';
import { ContractsHint } from './contracts-hint';
import { EdgeEntry } from './edge-entry';

/** The schema view reads only the index of the contracts, never the file. */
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
