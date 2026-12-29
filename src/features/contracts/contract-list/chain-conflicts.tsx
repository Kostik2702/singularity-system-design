import type { ChainConflictsProps } from '../../../common/types/features/contracts/contract-list';
import { Notice } from '../../../ui/components/notice';
import { EdgeButtons } from './edge-buttons';

/** FR-81: жёлтая строка о расхождении - под списком цепочки и под пояснением пустой. */
export function ChainConflicts({ count, ...buttons }: ChainConflictsProps) {
  return (
    <Notice view="inline" tone="warning">
      <div data-testid="contracts-chain-conflicts" className="flex flex-col gap-2">
        <span>{buttons.t('chainConflicts', { count })}</span>
        <EdgeButtons {...buttons} />
      </div>
    </Notice>
  );
}
