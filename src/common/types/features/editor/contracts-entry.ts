import type { ContractSelection } from '../../model/contracts/selection';
import type { InspectorEntry } from './inspector-view';

/** Why the entry shows "!" instead of the number: the file of the contracts could not be used in this session. */
export type ContractsEntryBlocked = 'danger' | 'warning' | null;

export interface ContractsEntryProps {
  entry: InspectorEntry;
  /** The phase of the contracts of the open schema is `blocked` (ux.md 2.5): the "!" pill instead of the number. */
  blocked?: ContractsEntryBlocked;
  onOpen(selection: ContractSelection): void;
}
