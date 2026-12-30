import type { EdgeContractRef } from '@/common/types/model/contracts/contract';
import type { FocusTarget } from '@/common/types/features/contracts/focus';
import type { ContractListRow } from '@/common/types/features/contracts/rows';
import { FOCUS_TARGET } from '@/common/constants/features/contracts/focus-target';
import { DOM_SELECTOR } from '@/common/constants/shared/dom-selector';
import { rowsOf } from './list-places';

const FILTER_FIELD = '[data-focus="filter"]';

const FOCUSABLE_FIELD =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="combobox"], [role="textbox"]';

export function isEscapeTaken(event: KeyboardEvent): boolean {
  if (event.defaultPrevented) {
    return true;
  }

  const target = event.target;

  if (target instanceof Element && target.closest(FOCUSABLE_FIELD) !== null) {
    return true;
  }

  return document.querySelector('[role="dialog"], [role="listbox"]') !== null;
}

export function backTarget(
  shown: readonly ContractListRow[],
  restores?: EdgeContractRef,
): FocusTarget {
  const restored = shown.find(
    (row) => row.edgeId === restores?.edgeId && row.contractId === restores?.contractId,
  );

  return restored === undefined
    ? { kind: FOCUS_TARGET.first }
    : { kind: FOCUS_TARGET.row, key: restored.key };
}

function queryOne(root: HTMLElement, selector: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(selector);
}

function emptyListTarget(root: HTMLElement): HTMLElement | null {
  return queryOne(root, FILTER_FIELD) ?? queryOne(root, '[data-focus="empty"]');
}

export function findTarget(root: HTMLElement, target: FocusTarget): HTMLElement | null {
  const rows = rowsOf(root);

  // A filtered out row sends focus to the filter: on another row Delete would remove the wrong one.
  if (target.kind === FOCUS_TARGET.row) {
    const wanted = rows.find((row) => row.dataset['rowKey'] === target.key);

    return wanted ?? queryOne(root, FILTER_FIELD);
  }

  if (target.kind === FOCUS_TARGET.rowAt) {
    return rows[target.at] ?? rows.at(-1) ?? emptyListTarget(root);
  }

  if (target.kind === FOCUS_TARGET.first) {
    return queryOne(root, DOM_SELECTOR.contractRow) ?? emptyListTarget(root);
  }

  // A contract of an unknown form has no edit mode and no field: the heading takes the focus.
  if (target.kind === FOCUS_TARGET.field) {
    return queryOne(root, '[data-focus="field"]') ?? queryOne(root, '[data-focus="detail"]');
  }

  return queryOne(root, `[data-focus="${target.kind}"]`);
}

/** Counted over all rows, so that it holds when the filter has hidden this row itself. */
export function placeAmong(
  all: readonly ContractListRow[],
  shown: readonly ContractListRow[],
  key: string,
): number {
  const place = all.findIndex((row) => row.key === key);
  const before = new Set(all.slice(0, place).map((row) => row.key));

  return shown.filter((row) => before.has(row.key)).length;
}
