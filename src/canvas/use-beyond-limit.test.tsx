import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditorStore } from '@/editor';
import { blankSchema } from '@/model/fixtures';
import { holdBendDrag } from './waypoints/bend-drag';
import { useBeyondLimit } from './use-beyond-limit';

afterEach(cleanup);

describe('useBeyondLimit', () => {
  it.each([
    ['gone', { from: 9000, to: 0, was: 1, is: 0 }],
    ['come', { from: 0, to: 9000, was: 0, is: 1 }],
  ])(
    'the number is not %s while a bend is dragged, only at its end',
    (_, { from, to, was, is }) => {
      const store = createEditorStore(
        blankSchema({
          nodes: [{ id: 'a', type: 'service', name: 'A' }],
          layout: { nodes: { a: { x: from, y: 0 } }, edges: {} },
        }),
      );
      const { result } = renderHook(() => useBeyondLimit(store));

      act(() => holdBendDrag(true));

      act(() => {
        store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: to, y: 0 }] });
      });

      expect(result.current).toBe(was);
      act(() => holdBendDrag(false));
      expect(result.current).toBe(is);
    },
  );
});
