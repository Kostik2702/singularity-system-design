import type { ContractsSlotProps } from '@/common/types/features/editor/inspector/contracts-entry';
import { ContractsEntry } from './contracts-entry';

export function ContractsSlot({ entry, blocked, onOpen }: ContractsSlotProps) {
  if (entry === undefined || onOpen === undefined) {
    return null;
  }

  return <ContractsEntry entry={entry} blocked={blocked} onOpen={onOpen} />;
}
