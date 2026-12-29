import type {
  ContractSelection,
  EdgeContractEntry,
} from '@/common/types/model/contracts/selection';
import type { InspectorChainEntry, InspectorEntry } from './inspector-view';

/**
 * Why the entry shows "!" instead of the number: the contracts file could not be used in this
 * session.
 */
export type ContractsEntryBlocked = 'danger' | 'warning' | null;

export interface ContractsEntryProps {
  entry: InspectorEntry;
  blocked?: ContractsEntryBlocked;
  onOpen(selection: ContractSelection): void;
}

export interface ChainEntryProps extends Pick<ContractsEntryProps, 'onOpen'> {
  entry: InspectorChainEntry;
  blocked: ContractsEntryBlocked;
}

export interface EdgeEntryProps extends Pick<ContractsEntryProps, 'onOpen'> {
  entry: EdgeContractEntry;
  blocked: ContractsEntryBlocked;
}

/** Empty while the panel has no entry or no way to open it. */
export interface ContractsSlotProps extends Pick<ContractsEntryProps, 'blocked'> {
  entry?: ContractsEntryProps['entry'];
  onOpen?: ContractsEntryProps['onOpen'];
}
