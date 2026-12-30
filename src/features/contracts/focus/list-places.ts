import type {
  ContractListPlace,
  ContractListPlaces,
} from '@/common/types/features/contracts/focus';
import { DOM_SELECTOR } from '@/common/constants/shared/dom-selector';

const EDGE_SLACK_PX = 0.5;

export function rowsOf(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(DOM_SELECTOR.contractRow)];
}

// The list item, not its button: its size is known while `content-visibility` skips the content.
export function boxOf(element: HTMLElement): DOMRect {
  return (element.closest('li') ?? element).getBoundingClientRect();
}

/** The sticky row of actions covers the top of the scroll area. */
export function visibleArea(root: HTMLElement) {
  const { top } = root.getBoundingClientRect();
  const bar = root.querySelector('[data-actions]')?.getBoundingClientRect().bottom ?? top;

  return { top: bar, bottom: top + root.clientHeight };
}

function rowKeyIn(element: HTMLElement): string {
  const key = element.dataset['rowKey'];

  if (key === undefined) {
    throw new Error('A row of the contract list without its key');
  }

  return key;
}

export function listPlaces(root: HTMLElement, left: string | undefined): ContractListPlaces {
  const origin = root.getBoundingClientRect().top;
  const area = visibleArea(root);
  const leftRows: ContractListPlace[] = [];
  const wholeRows: ContractListPlace[] = [];

  for (const [order, element] of rowsOf(root).entries()) {
    const key = rowKeyIn(element);
    const box = boxOf(element);

    if (key === left) {
      leftRows.push([key, box.top - origin, order]);
    } else if (box.top >= area.top - EDGE_SLACK_PX && box.bottom <= area.bottom + EDGE_SLACK_PX) {
      wholeRows.push([key, box.top - origin, order]);
    }
  }

  return { left, rows: [...leftRows, ...wholeRows] };
}
