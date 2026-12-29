import type { Point } from './geometry';

/** The part of `Document` the lookup needs; jsdom has no `elementsFromPoint`, so it may be missing. */
export interface HitTest {
  elementsFromPoint?: (x: number, y: number) => Element[];
}

/**
 * Where the pointer was let go, in client coordinates. `event.target` cannot say: for a touch it is
 * the element the touch began on. A touch that ended has no `touches`, its point is in `changedTouches`.
 */
export function releasePoint(event: MouseEvent | TouchEvent): Point | null {
  if ('changedTouches' in event) {
    const touch = event.changedTouches[0];

    return touch ? { x: touch.clientX, y: touch.clientY } : null;
  }

  return { x: event.clientX, y: event.clientY };
}

/**
 * Id of the node whose body lies highest among the elements (listed from the topmost down), or
 * null. An element that is no part of a node (the name of an edge, a line) is passed over, so
 * whatever lies on a node does not hide it.
 */
export function topNodeId(elements: readonly Element[]): string | null {
  for (const element of elements) {
    const id = element.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;

    if (id !== undefined) {
      return id;
    }
  }

  return null;
}

/** Id of the node under the point where the drag ended, null over the empty sheet or where it cannot be told. */
export function nodeIdAtRelease(
  event: MouseEvent | TouchEvent,
  doc: HitTest = document,
): string | null {
  const point = releasePoint(event);

  if (point === null || typeof doc.elementsFromPoint !== 'function') {
    return null;
  }

  return topNodeId(doc.elementsFromPoint(point.x, point.y));
}
