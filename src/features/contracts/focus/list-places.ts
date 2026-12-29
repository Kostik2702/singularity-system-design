import type {
  ContractListPlace,
  ContractListPlaces,
} from '../../../common/types/features/contracts/focus';

const EDGE_SLACK_PX = 0.5;

export function rowsOf(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-row-key]')];
}

// Пункт списка, а не кнопка в нём: его размер известен и без отрисовки содержимого (`content-visibility`).
export function boxOf(element: HTMLElement): DOMRect {
  return (element.closest('li') ?? element).getBoundingClientRect();
}

/** Видимая часть области прокрутки: ниже липкой строки действий, выше нижнего края. */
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
