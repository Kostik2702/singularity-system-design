/**
 * Puts the focus back on the sheet after the bend at `index` (of `count`, before the removal) is
 * removed. After Delete the focus must not fall back to the page: the edge is still selected, and the
 * next Delete there would remove the edge. A bend that is not the last is replaced at its place by the
 * next one, which the keyed handles keep as the same element; the last one hands the focus to the
 * previous bend; the only one hands it to the edge.
 */
export function focusAfterRemoval(element: Element, index: number, count: number): void {
  const siblings = element.parentElement?.querySelectorAll<SVGElement>('[data-waypoint-index]');
  const neighbour = index === count - 1 ? siblings?.[index - 1] : undefined;

  (neighbour ?? (count === 1 ? element.closest<SVGElement>('.react-flow__edge') : null))?.focus();
}
