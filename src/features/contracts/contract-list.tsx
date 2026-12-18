import { Fragment } from 'react';
import { formOfEdgeType } from '../../model';
import { Button } from '../../ui/components/button';
import { Icon } from '../../ui/components/icon';
import { Notice } from '../../ui/components/notice';
import { ContractRow } from './contract-row';
import type { ListGroup, ListModel, ListRow } from './rows';
import type { SliceEdge } from './slice';
import type { T } from './use-t';

/** ↑ / ↓ на строке переходят к соседней строке (FR-118, Should). */
function moveFocus(event: React.KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
  const target = event.target as HTMLElement;
  if (!target.matches('[data-row-key]')) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-row-key]')];
  const next = rows[rows.indexOf(target) + (event.key === 'ArrowDown' ? 1 : -1)];
  if (next === undefined) return;
  event.preventDefault();
  next.focus();
}

function Empty({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      data-testid="contracts-empty"
      className="flex flex-col items-center gap-2 px-4 py-8 text-center"
    >
      <span className="grid size-control-md place-items-center rounded-md bg-accent/15 text-accent">
        <Icon name="contracts" />
      </span>
      <h2 data-focus="empty" tabIndex={-1} className="text-title text-text outline-none">
        {title}
      </h2>
      <p className="max-w-md text-body text-muted">{text}</p>
      {children}
    </div>
  );
}

/** Переходы на связи цепочки: пустая цепочка и FR-81 открывают ту же выборку одной связи. */
function EdgeButtons({
  model,
  edges,
  t,
  onOpenEdge,
}: {
  model: ListModel;
  edges: readonly SliceEdge[];
  t: T;
  onOpenEdge: (edgeId: string) => void;
}) {
  const [a, q, b] = model.lanes;
  const [e1, e2] = edges;
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {e1 !== undefined && a !== undefined && q !== undefined ? (
        <Button onClick={() => onOpenEdge(e1.id)}>
          {t('openEdge', { from: a.name, to: q.name })}
        </Button>
      ) : null}
      {e2 !== undefined && q !== undefined && b !== undefined ? (
        <Button onClick={() => onOpenEdge(e2.id)}>
          {t('openEdge', { from: q.name, to: b.name })}
        </Button>
      ) : null}
    </div>
  );
}

function Group({
  group,
  label,
  edge,
  t,
  onOpen,
}: {
  group: ListGroup;
  label: string | null;
  edge: SliceEdge;
  t: T;
  onOpen: (row: ListRow) => void;
}) {
  const list = (
    <ul aria-label={label ?? undefined} className="m-0 flex list-none flex-col gap-1 p-0">
      {group.rows.map((row) => (
        <ContractRow key={row.key} row={row} edge={edge} t={t} onOpen={() => onOpen(row)} />
      ))}
    </ul>
  );
  if (label === null) return list;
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
}: {
  model: ListModel;
  edges: readonly SliceEdge[];
  queueName: string;
  t: T;
  onOpen: (row: ListRow) => void;
  onOpenEdge: (edgeId: string) => void;
}) {
  const first = edges[0]!;
  const count = model.rows.length;
  if (count === 0) {
    if (model.kind === 'chain') {
      return (
        <Empty title={t('emptyChain.title')} text={t('emptyChain.text')}>
          <EdgeButtons model={model} edges={edges} t={t} onOpenEdge={onOpenEdge} />
        </Empty>
      );
    }
    return <Empty title={t('empty.title')} text={t(`empty.${formOfEdgeType(first.type)}`)} />;
  }
  const messages = model.kind !== 'edge';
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
    <div className="flex flex-col gap-2" onKeyDown={moveFocus}>
      <h2 data-testid="contracts-count" className="text-title text-text">
        {heading}
      </h2>
      {model.kind === 'queue' ? (
        <p className="text-caption text-muted">
          {t('otherParticipantsHidden', { queue: queueName })}
        </p>
      ) : null}
      {model.kind === 'chain' ? (
        <p className="text-caption text-muted">{t('chainOnlyShared')}</p>
      ) : null}
      {names}
      {model.groups.map((group) => (
        <Fragment key={group.key}>
          <Group
            group={group}
            label={model.kind === 'queue' && group.key !== 'other' ? t(`group.${group.key}`) : null}
            edge={edges.find((e) => e.id === group.rows[0]?.edgeId) ?? first}
            t={t}
            onOpen={onOpen}
          />
        </Fragment>
      ))}
      {model.kind === 'chain' && model.conflicts > 0 ? (
        <Notice view="inline" tone="warning">
          <div data-testid="contracts-chain-conflicts" className="flex flex-col gap-2">
            <span>{t('chainConflicts', { count: model.conflicts })}</span>
            <EdgeButtons model={model} edges={edges} t={t} onOpenEdge={onOpenEdge} />
          </div>
        </Notice>
      ) : null}
    </div>
  );
}
