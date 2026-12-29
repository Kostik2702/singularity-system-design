import type { ReactNode } from 'react';
import type {
  ActionRowProps,
  ContractEditBar,
  ContractsLevel,
  PositionStepsProps,
} from '../../../common/types/features/contracts/contracts-screen';
import type { Translate } from '../../../common/types/features/contracts/translate';
import { CONTRACTS_LEVEL } from '../../../common/constants/features/contracts-level';
import { Button } from '../../../ui/components/button';
import { Icon } from '../../../ui/components/icon';
import { IconButton } from '../../../ui/components/icon-button';
import { Tag } from '../../../ui/components/tag';

// only a contract with its own id in the file can be copied and removed
function copyAndDeleteOf(edit: ContractEditBar, t: Translate): ReactNode {
  if (!edit.hasId) {
    return null;
  }

  return (
    <>
      <Button onClick={edit.onDuplicate}>{t('duplicate')}</Button>
      <Button variant="danger" onClick={edit.onDelete}>
        {t('delete')}
      </Button>
    </>
  );
}

/** Действия правки справа в ряду: на списке «Добавить», на детали - действия открытой строки. */
function editActions(
  level: ContractsLevel,
  edit: ContractEditBar | undefined,
  t: Translate,
): ReactNode {
  if (edit === undefined) {
    return null;
  }

  if (level === CONTRACTS_LEVEL.list) {
    if (!edit.showAdd) {
      return null;
    }

    return (
      <Button variant="primary" data-focus="add" onClick={edit.onAdd}>
        <Icon name="plus" size="sm" />
        {edit.addLabel}
      </Button>
    );
  }

  if (!edit.hasRow) {
    return null;
  }

  const toggleText = t(edit.editing ? 'done' : 'edit');

  return (
    <div className="flex items-center gap-2">
      {copyAndDeleteOf(edit, t)}
      {edit.editable ? (
        <Button variant="primary" data-focus="edit" onClick={edit.onToggle}>
          {toggleText}
        </Button>
      ) : null}
    </div>
  );
}

// "3 of 7" with the steps to the neighbours. A function, not a component: the row is drawn on each key press
// in a field, and the number of components drawn then is held to a budget.
function positionStepsOf({ position, t, onPrev, onNext }: PositionStepsProps): ReactNode {
  if (position === null) {
    return null;
  }

  return (
    <div className="flex items-center gap-1">
      <IconButton
        icon="chevron-left"
        aria-label={t('prev')}
        disabled={position.index <= 1}
        onClick={onPrev}
      />
      <span className="text-caption text-muted">
        {t('position', { index: position.index, total: position.total })}
      </span>
      <IconButton
        icon="chevron-right"
        aria-label={t('next')}
        disabled={position.index >= position.total}
        onClick={onNext}
      />
    </div>
  );
}

export function ActionRow(props: ActionRowProps) {
  const { level, t, readOnly, edit, position, onBack, onPrev, onNext } = props;
  const actions = editActions(level, edit, t);

  return (
    <div
      data-actions
      className="sticky -top-5 z-10 -mx-4 -mt-4 flex items-center gap-2 rounded-t-lg border-b border-border bg-panel px-4 py-2"
    >
      <Button variant="quiet" data-focus="back" onClick={onBack}>
        <Icon name="arrow-left" size="sm" />
        {t(level === CONTRACTS_LEVEL.detail ? 'backToList' : 'backToSchema')}
      </Button>
      {positionStepsOf({ position, t, onPrev, onNext })}
      <div className="flex-1" />
      {readOnly ? <span className="text-caption text-muted">{t('chainEditHint')}</span> : null}
      {readOnly ? <Tag>{t('readOnly')}</Tag> : null}
      {actions}
    </div>
  );
}
