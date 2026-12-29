import { Fragment, memo, useId } from 'react';
import type { ContractRowActions } from '../../common/types/features/contracts/contract-row';
import type { ContractListRow, ContractRowStep } from '../../common/types/features/contracts/rows';
import type { SliceEdge } from '../../common/types/features/contracts/slice';
import type { Translate } from '../../common/types/features/contracts/translate';
import type { SequenceStep } from '../../common/types/ui/sequence';
import { IconButton } from '../../ui/components/icon-button';
import { Sequence } from '../../ui/components/sequence';
import { Tag } from '../../ui/components/tag';
import { ListItem } from '../../ui/components/list-item';
import { rowWarningTexts } from './detail-model';
import { Marks, rowMarks } from './marks';
import { rowSides, trimTags } from './rows';
import { sameValue } from './same-value';

export function rowTitle(row: ContractListRow, t: Translate): string {
  return row.description.title ?? t('untitled');
}

const sidesText = (sides: { from: string; to: string }): string => `${sides.from} → ${sides.to}`;

/**
 * Видимый текст строки в видимом порядке: заголовок, тексты отметок (с счётчиком предупреждений), стороны, затем стрелки (подпись с ролью
 * или метки исходов с «+N»). Из тех же данных, что рисуют строку; имя кнопки начинается с него (WCAG 2.5.3).
 */
export function rowVisibleParts(row: ContractListRow, edge: SliceEdge, t: Translate): string[] {
  const parts = [rowTitle(row, t)];

  for (const mark of rowMarks(row, edge, t)) {
    parts.push(mark.text);
  }

  const sides = rowSides(row);

  if (sides !== null) {
    parts.push(sidesText(sides));
  }

  for (const step of row.steps) {
    if (step.tags.length > 0) {
      const { shown, hidden } = trimTags(step.tags);

      for (const tag of shown) {
        parts.push(tag.text);
      }

      if (hidden > 0) {
        parts.push(`+${hidden}`);
      }
    } else {
      parts.push(stepLabel(step, t));
    }
  }

  return parts.filter((part) => part !== '');
}

/**
 * Доступное имя строки (FR-121): видимый текст подряд, затем пояснения, которых на экране нет:
 * полные списки ответов и ошибок и длинные подписи отметок.
 */
export function rowAccessibleName(row: ContractListRow, edge: SliceEdge, t: Translate): string {
  const { description } = row;
  const parts = rowVisibleParts(row, edge, t);

  if (row.steps.length === 0 && description.signature !== '') {
    parts.push(description.signature);
  }

  if (description.outcomes.ok.length > 0) {
    parts.push(t('outcomes.ok', { list: description.outcomes.ok.join(', ') }));
  }

  if (description.outcomes.errors.length > 0) {
    parts.push(t('outcomes.errors', { list: description.outcomes.errors.join(', ') }));
  }

  for (const mark of rowMarks(row, edge, t)) {
    if (mark.a11y !== mark.text) {
      parts.push(mark.a11y);
    }
  }

  parts.push(...rowWarningTexts(row, t));

  return parts.join(', ');
}

export function stepLabel(step: ContractRowStep, t: Translate): string {
  if (step.role === null) {
    return step.label;
  }

  const role = t(`role.${step.role}`);

  return step.label === '' ? role : `${step.label} · ${role}`;
}

/** Метки исходов одной стрелки: первые 6 и «+N» (ux.md §2.1); полный список - в доступном имени. */
export const OutcomeTags = memo(function OutcomeTags({
  step,
  all,
  t,
}: {
  step: ContractRowStep;
  all?: boolean;
  t: Translate;
}) {
  const { shown, hidden } = all ? { shown: step.tags, hidden: 0 } : trimTags(step.tags);

  return (
    <span className="inline-flex items-center gap-1.5">
      {shown.map((tag, i) => (
        // Пробел между метками: без него видимый текст слипается («200401») - SSD-556
        <Fragment key={`${tag.text}-${i}`}>
          {i > 0 ? ' ' : null}
          <Tag tone={tag.tone}>{tag.text}</Tag>
        </Fragment>
      ))}
      {hidden > 0 ? (
        <>
          {' '}
          <Tag title={t('outcomes.more', { count: hidden })}>{`+${hidden}`}</Tag>
        </>
      ) : null}
    </span>
  );
}, sameValue);

export function sequenceSteps(row: ContractListRow, t: Translate, all: boolean): SequenceStep[] {
  return row.steps.map((step, i) => ({
    key: step.key,
    from: step.from,
    to: step.to,
    dashed: step.dashed,
    // подсказка у обрезанной подписи (FR-17): полный текст, у стрелки исходов - все метки
    title: step.tags.length > 0 ? step.tags.map((tag) => tag.text).join(', ') : stepLabel(step, t),
    // Пробел между шагами: без него подписи слипаются («publishesreads», «/login200») - SSD-556
    label: (
      <Fragment>
        {i > 0 ? ' ' : null}
        {step.tags.length > 0 ? <OutcomeTags step={step} all={all} t={t} /> : stepLabel(step, t)}
      </Fragment>
    ),
  }));
}

export function ContractRow({
  row,
  edge,
  t,
  onOpen,
  actions,
}: {
  row: ContractListRow;
  edge: SliceEdge;
  t: Translate;
  onOpen: () => void;
  actions?: ContractRowActions;
}) {
  const title = rowTitle(row, t);
  const sides = rowSides(row);
  const titleId = useId();

  return (
    <li
      data-testid="contract-row"
      data-contract-id={row.contractId}
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 76px' }}
      className="group relative list-none"
    >
      <ListItem
        size="auto"
        // the ring goes inside: content-visibility on the li clips anything outside the row
        className="focus-visible:-outline-offset-2"
        data-row-key={row.key}
        aria-label={rowAccessibleName(row, edge, t)}
        onClick={onOpen}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2" title={title}>
            <span id={titleId} className="min-w-0 truncate font-semibold text-text">
              {title}
            </span>
            <Marks marks={rowMarks(row, edge, t)} />
          </span>
          {/* Пробел между блоками: без него axe читает видимый текст слитно («LoginPOST /login») - SSD-555; стороны - SSD-563 */}{' '}
          {sides === null ? null : (
            <>
              <span className="truncate text-caption text-muted" title={sidesText(sides)}>
                {sidesText(sides)}
              </span>{' '}
            </>
          )}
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
      {actions === undefined ? null : (
        <div
          data-testid="row-actions"
          className="absolute top-1 right-1 flex items-center gap-0.5 rounded-md bg-panel opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
        >
          <IconButton
            icon="chevron-down"
            size={24}
            className="rotate-180"
            aria-label={t('moveUp')}
            aria-describedby={titleId}
            // не `disabled`: кнопка строки, дошедшей до края, оставляет фокус на себе (SSD-808, G-5)
            aria-disabled={actions.onUp === undefined || undefined}
            onClick={actions.onUp}
          />
          <IconButton
            icon="chevron-down"
            size={24}
            aria-label={t('moveDown')}
            aria-describedby={titleId}
            aria-disabled={actions.onDown === undefined || undefined}
            onClick={actions.onDown}
          />
          {actions.onDuplicate === undefined ? null : (
            <IconButton
              icon="copy"
              size={24}
              aria-label={t('duplicate')}
              aria-describedby={titleId}
              onClick={actions.onDuplicate}
            />
          )}
          {actions.onDelete === undefined ? null : (
            <IconButton
              icon="trash"
              size={24}
              aria-label={t('delete')}
              aria-describedby={titleId}
              onClick={actions.onDelete}
            />
          )}
        </div>
      )}
    </li>
  );
}
