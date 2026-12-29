import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SheetLinksInput } from '../../../../common/types/features/editor/session-view';
import { useSheetLinks } from './use-sheet-links';

afterEach(cleanup);

describe('useSheetLinks: the way the palette adds to the sheet', () => {
  it('adds to the sheet while it stands, and nowhere once it is gone', () => {
    const addRef: SheetLinksInput['addRef'] = { current: null };
    const addNode = vi.fn();
    const input: SheetLinksInput = {
      canvas: { getViewport: vi.fn() } as unknown as SheetLinksInput['canvas'],
      onEnterContracts: vi.fn(),
      addNode,
      addRef,
      isModelBusy: false,
      takeLater: undefined,
      sessionKey: 1,
    };
    const { unmount } = renderHook(() => useSheetLinks(input));

    addRef.current?.('service');
    unmount();
    addRef.current?.('queue');
    expect(addNode.mock.calls).toEqual([['service']]);
  });
});
