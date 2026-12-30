import { screen, fireEvent } from '@testing-library/react';
import type { Point } from '@/common/types/canvas/point';
import { toClientPoint } from './fixtures-dom';

export function bendOnScreen(): Point {
  const match = /translate\((-?[\d.]+) (-?[\d.]+)\)/.exec(
    bendHandle().getAttribute('transform') ?? '',
  );

  return { x: Number(match?.[1]), y: Number(match?.[2]) };
}

export function bendHandle() {
  return screen.getAllByTestId('canvas-waypoint')[0] as unknown as SVGGElement;
}

export function dragBend(...points: Point[]) {
  for (const point of points) {
    fireEvent.pointerMove(bendHandle(), { pointerId: 1, buttons: 1, ...toClientPoint(point) });
  }
}
