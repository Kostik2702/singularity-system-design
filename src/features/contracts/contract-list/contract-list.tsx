import { Fragment } from 'react';
import type { ContractListProps } from '../../../common/types/features/contracts/contract-list';
import type { ContractListGroup } from '../../../common/types/features/contracts/rows';
import type { Translate } from '../../../common/types/features/contracts/translate';
import { CONTRACT_LIST_KIND } from '../../../common/constants/features/contract-list-kind';
import { QUEUE_GROUP } from '../../../common/constants/features/queue-group';
import { emptyListOf } from './empty-list';
import { FilterField } from './filter-field';
import { Group } from './group';
import { LaneNames } from './lane-names';
import { ListConflicts } from './list-conflicts';
import { handleListKeyDown } from './list-keys';

/** Only the groups of a queue are named, and not the one of the other messages. */
function groupLabelOf(
  kind: ContractListProps['model']['kind'],
  { key }: ContractListGroup,
  t: Translate,
): string | null {
  const isNamed = kind === CONTRACT_LIST_KIND.queue && key !== QUEUE_GROUP.other;

  return isNamed ? t(`group.${key}`) : null;
}

/** Список выборки (ux.md §2.1, вариант B): счётчик, имена сторон, группы очереди, пустые состояния. */
export function ContractList(props: ContractListProps) {
  const { model, edges, first, queueName, t, onOpen, onOpenEdge, edit } = props;
  const count = model.rows.length;

  if (count === 0 && (edit === undefined || edit.total === 0)) {
    return emptyListOf(props);
  }

  const isMessages = model.kind !== CONTRACT_LIST_KIND.edge;
  const heading = t(isMessages ? 'messageCount' : 'count', { count });

  return (
    <div
      className="flex flex-col gap-2"
      onKeyDown={(event) => handleListKeyDown(event, model, edit)}
    >
      <h2 data-testid="contracts-count" className="text-title text-text">
        {heading}
      </h2>
      <FilterField edit={edit} t={t} />
      {count === 0 ? <p className="text-body text-muted">{t('filter.empty')}</p> : null}
      {model.kind === CONTRACT_LIST_KIND.queue ? (
        <p className="text-caption text-muted">
          {t('otherParticipantsHidden', { queue: queueName })}
        </p>
      ) : null}
      {model.kind === CONTRACT_LIST_KIND.chain ? (
        <p className="text-caption text-muted">{t('chainOnlyShared')}</p>
      ) : null}
      <LaneNames lanes={model.lanes} />
      {model.groups.map((group) => (
        <Fragment key={group.key}>
          <Group
            group={group}
            label={groupLabelOf(model.kind, group, t)}
            edge={edges.find((edge) => edge.id === group.rows[0]?.edgeId) ?? first}
            t={t}
            onOpen={onOpen}
            actionsOf={edit?.actionsOf}
          />
        </Fragment>
      ))}
      <ListConflicts model={model} edges={edges} t={t} onOpenEdge={onOpenEdge} />
    </div>
  );
}
