import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SliceEdge } from '@/common/types/features/contracts/slice';
import { SidesHeader } from './sides-header';

afterEach(cleanup);

function end(id: string) {
  return { id, name: id, type: 'service' };
}

function lineOf(type: string): string[] {
  const edge = { id: 'e1', type, name: '', from: end('a'), to: end('b') } as SliceEdge;

  render(<SidesHeader edges={[edge]} queue={null} t={(key) => key} />);
  const line = screen
    .getByTestId('contracts-sides')
    .querySelector('div[aria-hidden] > :last-child');

  return line?.className.split(' ') ?? [];
}

const toRight = 'forced-colors:after:[clip-path:polygon(0_0,100%_50%,0_100%)]';
const toLeft = 'forced-colors:before:[clip-path:polygon(100%_0,0_50%,100%_100%)]';

describe('наконечники шапки сторон в forced-colors (SSD-932)', () => {
  it('обрезаны в треугольник: система красит прозрачные рамки, выходит квадрат', () => {
    const classes = lineOf('http');

    expect(classes).toContain(toRight);
    expect(classes).not.toContain(toLeft);
  });

  it('у WebSocket обрезаны оба: левый (before) тоже иначе остаётся квадратом', () => {
    const classes = lineOf('websocket');

    expect(classes).toContain(toRight);
    expect(classes).toContain(toLeft);
  });
});

describe('the line of the link in the head of the sides', () => {
  it.each([
    ['async', true],
    ['http', false],
    ['websocket', false],
  ])('of the %s link is dashed: %s', (type, isDashed) => {
    const classes = lineOf(type);

    expect(classes.includes('border-dashed')).toBe(isDashed);
  });
});
