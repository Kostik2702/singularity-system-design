import type { ContractListRow, ContractRowStep } from '@/common/types/features/contracts/rows';
import type { SliceEdge } from '@/common/types/features/contracts/slice';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { EdgeEndNames } from '@/common/types/features/contracts/contract-detail';
import { rowWarningTexts } from '@/features/contracts/detail-model';
import { rowMarks } from '@/features/contracts/marks';
import { rowSides, trimTags } from '@/features/contracts/rows';

export function rowTitle(row: ContractListRow, t: Translate): string {
  return row.description.title ?? t('untitled');
}

export function sidesText(sides: EdgeEndNames): string {
  return `${sides.from} → ${sides.to}`;
}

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
