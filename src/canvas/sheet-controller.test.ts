import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { focusAfterRemoval, useLatest } from './sheet-controller';

const SVG = 'http://www.w3.org/2000/svg';

/** An edge group with `count` bends in it, each focusable like the real handles. */
function edgeWithBends(count: number) {
  const edge = document.createElementNS(SVG, 'g');

  edge.setAttribute('class', 'react-flow__edge');
  edge.setAttribute('tabindex', '0');
  const bends = Array.from({ length: count }, (_, index) => {
    const bend = document.createElementNS(SVG, 'g') as SVGElement;

    bend.setAttribute('data-waypoint-index', String(index));
    bend.setAttribute('tabindex', '0');
    edge.append(bend);

    return bend;
  });

  document.body.append(edge);

  return { edge: edge as unknown as SVGElement, bends };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('focusAfterRemoval', () => {
  it('moves the focus to the previous bend when the last one is removed', () => {
    const { bends } = edgeWithBends(3);

    bends[2]!.focus();
    focusAfterRemoval(bends[2]!, 2, 3);
    expect(document.activeElement).toBe(bends[1]);
  });

  it('moves the focus to the edge when the only bend is removed', () => {
    const { edge, bends } = edgeWithBends(1);

    bends[0]!.focus();
    focusAfterRemoval(bends[0]!, 0, 1);
    expect(document.activeElement).toBe(edge);
  });

  it('leaves the focus alone when a bend that is not the last is removed: the next one takes its place', () => {
    const { bends } = edgeWithBends(3);

    bends[1]!.focus();
    focusAfterRemoval(bends[1]!, 1, 3);
    expect(document.activeElement).toBe(bends[1]);
  });

  it('does not send the focus to the edge when other bends stay and the removed one is the first', () => {
    const { bends } = edgeWithBends(2);

    bends[0]!.focus();
    focusAfterRemoval(bends[0]!, 0, 2);
    expect(document.activeElement).toBe(bends[0]);
  });

  it('does nothing for a bend with no parent and no edge', () => {
    const lone = document.createElementNS(SVG, 'g') as SVGElement;

    expect(() => focusAfterRemoval(lone, 0, 1)).not.toThrow();
    expect(document.activeElement).toBe(document.body);
  });
});

describe('useLatest', () => {
  it('starts with the first value', () => {
    const { result } = renderHook(() => useLatest('a'));

    expect(result.current.current).toBe('a');
  });

  it('holds the value of the last render and keeps the identity of the ref', () => {
    const { result, rerender } = renderHook(({ value }) => useLatest(value), {
      initialProps: { value: 1 },
    });
    const ref = result.current;

    rerender({ value: 2 });
    expect(result.current).toBe(ref);
    expect(ref.current).toBe(2);
  });

  it('is written after the render is committed, not during it', () => {
    const seenDuringRender: number[] = [];
    const { rerender } = renderHook(
      ({ value }) => {
        const ref = useLatest(value);

        seenDuringRender.push(ref.current);

        return ref;
      },
      { initialProps: { value: 1 } },
    );

    rerender({ value: 2 });
    expect(seenDuringRender).toEqual([1, 1]);
  });
});
