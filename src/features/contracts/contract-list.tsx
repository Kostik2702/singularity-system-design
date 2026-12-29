import { Fragment } from 'react';
import type {
  ChainConflictsProps,
  ContractGroupProps,
  ContractListEmptyProps,
  ContractListProps,
  EdgeButtonsProps,
} from '../../common/types/features/contracts/contract-list';
import { KEYBOARD_KEY } from '../../common/constants/shared/keyboard-key';
import { CONTRACT_LIST_KIND } from '../../common/constants/features/contract-list-kind';
import { QUEUE_GROUP } from '../../common/constants/features/queue-group';
import { formOfEdgeType } from '../../model';
import { Button } from '../../ui/components/button';
import { Icon } from '../../ui/components/icon';
import { Notice } from '../../ui/components/notice';
import { Input } from '../../ui/components/input';
import { ContractRow } from './contract-row';

/** ↑ / ↓ на строке переходят к соседней строке (FR-118, Should). */
function moveFocus(event: React.KeyboardEvent<HTMLElement>): void {
  if (event.key !== KEYBOARD_KEY.arrowUp && event.key !== KEYBOARD_KEY.arrowDown) {
    return;
  }

  const target = event.target as HTMLElement;

  if (!target.matches('[data-row-key]')) {
    return;
  }

  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-row-key]')];
  const next = rows[rows.indexOf(target) + (event.key === KEYBOARD_KEY.arrowDown ? 1 : -1)];

  if (next === undefined) {
    return;
  }

  event.preventDefault();
  next.focus();
}

function Empty({ title, text, focusOnTitle = true, children }: ContractListEmptyProps) {
  return (
    <div
      data-testid="contracts-empty"
      className="flex flex-col items-center gap-2 px-4 py-8 text-center"
    >
      <span className="grid size-control-md place-items-center rounded-md bg-accent/15 text-accent">
        <Icon name="contracts" />
      </span>
      <h2
        {...(focusOnTitle ? { 'data-focus': 'empty' } : {})}
        tabIndex={-1}
        className="text-title text-text outline-none"
      >
        {title}
      </h2>
      <p className="max-w-md text-body text-muted">{text}</p>
      {children}
    </div>
  );
}

/** Переходы на связи цепочки: пустая цепочка и FR-81 открывают ту же выборку одной связи. */
function EdgeButtons({ model, edges, t, onOpenEdge, labelKey = 'openEdge' }: EdgeButtonsProps) {
  const [a, q, b] = model.lanes;
  const [e1, e2] = edges;

  return (
    <div className="flex flex-wrap justify-center gap-2">
      {e1 !== undefined && a !== undefined && q !== undefined ? (
        <Button onClick={() => onOpenEdge(e1.id)}>
          {t(labelKey, { from: a.name, to: q.name })}
        </Button>
      ) : null}
      {e2 !== undefined && q !== undefined && b !== undefined ? (
        <Button onClick={() => onOpenEdge(e2.id)}>
          {t(labelKey, { from: q.name, to: b.name })}
        </Button>
      ) : null}
    </div>
  );
}

/** FR-81: жёлтая строка о расхождении - под списком цепочки и под пояснением пустой. */
function ChainConflicts({ count, ...buttons }: ChainConflictsProps) {
  return (
    <Notice view="inline" tone="warning">
      <div data-testid="contracts-chain-conflicts" className="flex flex-col gap-2">
        <span>{buttons.t('chainConflicts', { count })}</span>
        <EdgeButtons {...buttons} />
      </div>
    </Notice>
  );
}

function Group({ group, label, edge, t, onOpen, actionsOf }: ContractGroupProps) {
  const list = (
    <ul aria-label={label ?? undefined} className="m-0 flex list-none flex-col gap-1 p-0">
      {group.rows.map((row) => (
        <ContractRow
          key={row.key}
          row={row}
          edge={edge}
          t={t}
          onOpen={() => onOpen(row)}
          {...(actionsOf === undefined ? {} : { actions: actionsOf(row, group) })}
        />
      ))}
    </ul>
  );

  if (label === null) {
    return list;
  }

  return (
    <section className="flex flex-col gap-1" data-group={group.key}>
      <h3 className="flex items-baseline gap-2 text-body font-semibold text-text">
        {label}
        <span className="text-caption font-normal text-faint">{group.rows.length}</span>
      </h3>
      {list}
    </section>
  );
}

/** Список выборки (ux.md §2.1, вариант B): счётчик, имена сторон, группы очереди, пустые состояния. */
export function ContractList({
  model,
  edges,
  queueName,
  t,
  onOpen,
  onOpenEdge,
  edit,
}: ContractListProps) {
  const first = edges[0]!;
  const count = model.rows.length;

  if (count === 0 && (edit === undefined || edit.total === 0)) {
    if (model.kind === CONTRACT_LIST_KIND.chain) {
      const buttons = { model, edges, t, onOpenEdge };
      const differs = model.conflicts > 0;

      return (
        <div className="flex flex-col gap-2">
          <Empty title={t('emptyChain.title')} text={t('emptyChain.text')}>
            {differs ? null : <EdgeButtons {...buttons} />}
          </Empty>
          {differs ? <ChainConflicts count={model.conflicts} {...buttons} /> : null}
        </div>
      );
    }

    return (
      <Empty
        title={t('empty.title')}
        text={t(`empty.${formOfEdgeType(first.type)}`)}
        focusOnTitle={edit === undefined}
      >
        {edit === undefined ? null : (
          <Button variant="primary" data-focus="empty" onClick={edit.onAdd}>
            <Icon name="plus" size="sm" />
            {edit.addLabel}
          </Button>
        )}
      </Empty>
    );
  }

  const messages = model.kind !== CONTRACT_LIST_KIND.edge;
  const heading = t(messages ? 'messageCount' : 'count', { count });
  const lanes = model.lanes;
  const names = (
    <div aria-hidden="true" className="flex justify-between text-caption text-muted">
      {lanes.map((lane) => (
        <span key={lane.id} className="max-w-1/3 truncate">
          {lane.name}
        </span>
      ))}
    </div>
  );

  return (
    <div
      className="flex flex-col gap-2"
      onKeyDown={(event) => {
        moveFocus(event);

        if (
          edit === undefined ||
          (event.key !== KEYBOARD_KEY.delete && event.key !== KEYBOARD_KEY.backspace)
        ) {
          return;
        }

        const target = event.target as HTMLElement;

        if (!target.matches('[data-row-key]')) {
          return;
        }

        const row = model.rows.find((r) => r.key === target.dataset['rowKey']);

        if (row === undefined) {
          return;
        }

        event.preventDefault();

        // Зажатая клавиша удалила бы и следующие строки: фокус после удаления уже на соседе (SSD-800).
        if (!event.repeat) {
          edit.onDeleteRow(row);
        }
      }}
    >
      <h2 data-testid="contracts-count" className="text-title text-text">
        {heading}
      </h2>
      {edit !== undefined && edit.filter !== null ? (
        <Input
          label={t('filter.label')}
          type="search"
          data-focus="filter"
          value={edit.filter}
          onChange={(e) => edit.onFilter(e.target.value)}
        />
      ) : null}
      {count === 0 ? <p className="text-body text-muted">{t('filter.empty')}</p> : null}
      {model.kind === CONTRACT_LIST_KIND.queue ? (
        <p className="text-caption text-muted">
          {t('otherParticipantsHidden', { queue: queueName })}
        </p>
      ) : null}
      {model.kind === CONTRACT_LIST_KIND.chain ? (
        <p className="text-caption text-muted">{t('chainOnlyShared')}</p>
      ) : null}
      {names}
      {model.groups.map((group) => (
        <Fragment key={group.key}>
          <Group
            group={group}
            label={
              model.kind === CONTRACT_LIST_KIND.queue && group.key !== QUEUE_GROUP.other
                ? t(`group.${group.key}`)
                : null
            }
            edge={edges.find((e) => e.id === group.rows[0]?.edgeId) ?? first}
            t={t}
            onOpen={onOpen}
            {...(edit === undefined ? {} : { actionsOf: edit.actionsOf })}
          />
        </Fragment>
      ))}
      {model.kind === CONTRACT_LIST_KIND.chain && model.conflicts > 0 ? (
        <ChainConflicts
          count={model.conflicts}
          model={model}
          edges={edges}
          t={t}
          onOpenEdge={onOpenEdge}
          labelKey="openOnEdge"
        />
      ) : null}
    </div>
  );
}
