import type {
  AddFirstButtonProps,
  ContractListProps,
} from '@/common/types/features/contracts/contract-list';
import { CONTRACT_LIST_KIND } from '@/common/constants/features/contracts/contract-list-kind';
import { formOfEdgeType } from '@/model';
import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { ChainConflicts } from './chain-conflicts';
import { EdgeButtons } from './edge-buttons';
import { Empty } from './empty-state';

function AddFirstButton({ edit }: AddFirstButtonProps) {
  if (edit === undefined) {
    return null;
  }

  return (
    <Button variant="primary" data-focus="empty" onClick={edit.onAdd}>
      <Icon name="plus" size="sm" />
      {edit.addLabel}
    </Button>
  );
}

export function emptyListOf({ model, edges, first, t, onOpenEdge, edit }: ContractListProps) {
  if (model.kind === CONTRACT_LIST_KIND.chain) {
    const buttons = { model, edges, t, onOpenEdge };
    const hasConflicts = model.conflicts > 0;

    return (
      <div className="flex flex-col gap-2">
        <Empty title={t('emptyChain.title')} text={t('emptyChain.text')}>
          {hasConflicts ? null : <EdgeButtons {...buttons} />}
        </Empty>
        {hasConflicts ? <ChainConflicts count={model.conflicts} {...buttons} /> : null}
      </div>
    );
  }

  return (
    <Empty
      title={t('empty.title')}
      text={t(`empty.${formOfEdgeType(first.type)}`)}
      shouldFocusTitle={edit === undefined}
    >
      <AddFirstButton edit={edit} />
    </Empty>
  );
}
