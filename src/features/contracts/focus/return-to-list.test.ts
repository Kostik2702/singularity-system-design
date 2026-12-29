import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusTarget } from '../../../common/types/features/contracts/focus';
import { returnToList } from './return-to-list';

const VIEW_HEIGHT_PX = 600;
const frames: FrameRequestCallback[] = [];
const target: FocusTarget = { k: 'row', key: 'a' };

beforeEach(() => {
  frames.length = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function listWithOneRow() {
  const root = document.body.appendChild(document.createElement('div'));

  root.innerHTML = '<ul><li><button data-row-key="a">a</button></li></ul>';
  Object.defineProperty(root, 'clientHeight', { value: VIEW_HEIGHT_PX });
  root.scrollTop = 0;

  return {
    root,
    item: root.querySelector('li') as HTMLLIElement,
    row: root.querySelector('button') as HTMLButtonElement,
  };
}

/** Runs the frames one by one and tells how many were asked for. */
function framesAskedFor(): number {
  let run = 0;

  while (run < frames.length && run < 100) {
    frames[run]?.(0);
    run += 1;
  }

  return frames.length;
}

describe('returnToList', () => {
  it('measures the row after focusing it, when the focus gives the row its real height', () => {
    const { root, item, row } = listWithOneRow();

    vi.spyOn(item, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, 500, 0, document.activeElement === row ? 200 : 20),
    );

    returnToList(root, null, target);

    expect(root.scrollTop).toBe(100);
  });

  it('waits three frames for a list that is already at rest', () => {
    const { root } = listWithOneRow();

    returnToList(root, null, target);

    expect(framesAskedFor()).toBe(3);
  });

  it('gives up after ten frames on a list that keeps moving', () => {
    const { root, item } = listWithOneRow();
    let top = 0;

    vi.spyOn(item, 'getBoundingClientRect').mockImplementation(() => {
      top += 5;

      return new DOMRect(0, top, 0, 20);
    });

    returnToList(root, { left: undefined, rows: [['a', 0, 0]] }, target);

    expect(framesAskedFor()).toBe(10);
  });
});
