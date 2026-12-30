import { describe, expect, it, vi } from 'vitest';
import { labelHeightsOf, parseHeights } from './edge-label-sizes';

describe('EdgeLabelHeights: the measured heights of the names of a sheet (SSD-355)', () => {
  it('reads the heights of the ids asked for, in their order, 0 for a name not measured', () => {
    const heights = labelHeightsOf({});

    heights.set('e2', 44);
    heights.set('e1', 27);
    expect(heights.read(['e1', 'e2', 'e3'])).toBe('27,44,0');
    expect(parseHeights('27,44,0')).toEqual([27, 44, 0]);
    expect(parseHeights('')).toEqual([]);
  });

  it('tells its readers only of a change: the same height again is not news', () => {
    const heights = labelHeightsOf({});
    const listener = vi.fn();
    const stop = heights.subscribe(listener);

    heights.set('e1', 27);
    heights.set('e1', 27);
    expect(listener).toHaveBeenCalledTimes(1);
    heights.set('e1', 44);
    expect(listener).toHaveBeenCalledTimes(2);
    heights.drop('e1');
    heights.drop('e1');
    expect(listener).toHaveBeenCalledTimes(3);
    expect(heights.read(['e1'])).toBe('0');
    stop();
    heights.set('e1', 60);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('keeps the sheets apart: the same ids on two sheets do not share heights', () => {
    const [one, other] = [{}, {}];

    labelHeightsOf(one).set('e1', 60);
    expect(labelHeightsOf(one)).toBe(labelHeightsOf(one));
    expect(labelHeightsOf(other).read(['e1'])).toBe('0');
  });
});
