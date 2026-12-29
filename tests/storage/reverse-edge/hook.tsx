// SSD-733: the REAL handler of the button "Reverse" (useSessionCommands.reverseEdge) over a session on the real disk,
// with a count of the reads of the C file.
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { EditorNotice } from '../../../src/common/types/features/editor/screen-notices';
import { EditorProvider } from '../../../src/editor';
import { useSessionCommands } from '../../../src/features/editor/screen/use-session-commands';
import { world, type WorldOptions } from './support';

export async function setup(o: WorldOptions) {
  let cReads = 0;
  const w = await world({
    ...o,
    before: async (p) => {
      await o.before?.(p);
      const fail = p.a.failRead;

      p.a.failRead = (path) => {
        if (path === p.cAbs) {
          cReads += 1;
        }

        return fail?.(path) ?? false;
      };
    },
  });
  const report = vi.fn<(notice: EditorNotice | null) => void>();
  const session = w.open();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EditorProvider store={session.store}>{children}</EditorProvider>
  );
  const hook = renderHook(
    () =>
      useSessionCommands({
        session,
        busy: false,
        report,
        canvas: { screenToSheet: (p) => p },
        sheetRef: { current: null },
        measureCorner: () => (c) => ({ x: c.x, y: c.y }),
      }),
    { wrapper },
  );
  const click = async (id: string) => {
    await act(async () => {
      await hook.result.current.reverseEdge(id);
    });
  };

  return { w, report, click, reads: () => cReads };
}
