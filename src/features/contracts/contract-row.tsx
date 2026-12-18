import { Fragment } from 'react';
import { Sequence, type SequenceStep } from '../../ui/components/sequence';
import { Tag } from '../../ui/components/tag';
import { ListItem } from '../../ui/components/list-item';
import { Marks, marksOf } from './marks';
import { trimTags, type ListRow, type RowStep } from './rows';
import type { SliceEdge } from './slice';
import type { T } from './use-t';

export function rowTitle(row: ListRow, t: T): string {
  return row.description.title ?? t('untitled');
}

/** Доступное имя строки (FR-121): заголовок, подпись, исходы и отметки; подпись не повторяет заголовок. */
export function rowAccessibleName(row: ListRow, edge: SliceEdge, t: T): string {
  const { description } = row;
  const title = rowTitle(row, t);
  const parts = [title];
  const signature = description.flow?.request.label ?? description.signature;
  if (signature !== '' && signature !== title) parts.push(signature);
  if (description.outcomes.ok.length > 0) {
    parts.push(t('outcomes.ok', { list: description.outcomes.ok.join(', ') }));
  }
  if (description.outcomes.errors.length > 0) {
    parts.push(t('outcomes.errors', { list: description.outcomes.errors.join(', ') }));
  }
  for (const mark of marksOf(row, edge, t)) parts.push(mark.a11y);
  return parts.join(', ');
}

export function stepLabel(step: RowStep, t: T): string {
  if (step.role === null) return step.label;
  const role = t(`role.${step.role}`);
  return step.label === '' ? role : `${step.label} · ${role}`;
}

/** Метки исходов одной стрелки: первые 6 и «+N» (ux.md §2.1); полный список - в доступном имени. */
export function OutcomeTags({ step, all, t }: { step: RowStep; all?: boolean; t: T }) {
  const { shown, hidden } = all ? { shown: step.tags, hidden: 0 } : trimTags(step.tags);
  return (
    <span className="inline-flex items-center gap-1.5">
      {shown.map((tag, i) => (
        <Tag key={`${tag.text}-${i}`} tone={tag.tone}>
          {tag.text}
        </Tag>
      ))}
      {hidden > 0 ? <Tag title={t('outcomes.more', { count: hidden })}>{`+${hidden}`}</Tag> : null}
    </span>
  );
}

export function sequenceSteps(row: ListRow, t: T, all: boolean): SequenceStep[] {
  return row.steps.map((step) => ({
    key: step.key,
    from: step.from,
    to: step.to,
    dashed: step.dashed,
    label:
      step.tags.length > 0 ? (
        <OutcomeTags step={step} all={all} t={t} />
      ) : (
        <Fragment>{stepLabel(step, t)}</Fragment>
      ),
  }));
}

export function ContractRow({
  row,
  edge,
  t,
  onOpen,
}: {
  row: ListRow;
  edge: SliceEdge;
  t: T;
  onOpen: () => void;
}) {
  const title = rowTitle(row, t);
  return (
    <li
      data-testid="contract-row"
      data-contract-id={row.contractId}
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 76px' }}
      className="list-none"
    >
      <ListItem
        size="auto"
        data-row-key={row.key}
        aria-label={rowAccessibleName(row, edge, t)}
        onClick={onOpen}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2" title={title}>
            <span className="min-w-0 truncate font-semibold text-text">{title}</span>
            <Marks marks={marksOf(row, edge, t)} />
          </span>
          <span aria-hidden="true" className="block">
            <Sequence
              mode="compact"
              label={title}
              lanes={row.lanes.map((lane) => ({ key: lane.id, head: null }))}
              steps={sequenceSteps(row, t, false)}
            />
          </span>
        </span>
      </ListItem>
    </li>
  );
}
