/**
 * The focus must not fall back to the page: the edge is still selected, and the next Delete would remove it.
 * It goes to the next bend (the same element, as the handles are keyed), else the previous one, else the edge.
 */
export function focusAfterRemoval(element: Element, index: number, count: number): void {
  const siblings = element.parentElement?.querySelectorAll<SVGElement>('[data-waypoint-index]');
  const neighbour = index === count - 1 ? siblings?.[index - 1] : undefined;

  (neighbour ?? (count === 1 ? element.closest<SVGElement>('.react-flow__edge') : null))?.focus();
}
