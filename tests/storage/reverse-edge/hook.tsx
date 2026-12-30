// The real handler of the button "Reverse" (useSessionCommands.reverseEdge) over a session on the real disk, with a
// count of the reads of the contracts file.
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';
import { EditorProvider } from '@/editor';
import { useSessionCommands } from '@/features/editor/screen/use-session-commands';
import { createWorld, type WorldOptions } from './support';

export async function setup(options: WorldOptions) {
  let contractsReads = 0;
  const world = await createWorld({
    ...options,
    before: async (paths) => {
      await options.before?.(paths);
      const fail = paths.adapter.failRead;

      paths.adapter.failRead = (path) => {
        if (path === paths.contractsAbsolutePath) {
          contractsReads += 1;
        }

        return fail?.(path) ?? false;
      };
    },
  });
  const report = vi.fn<(notice: EditorNotice | null) => void>();
  const session = world.open();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EditorProvider store={session.store}>{children}</EditorProvider>
  );
  const hook = renderHook(
    () =>
      useSessionCommands({
        session,
        isBusy: false,
        report,
        canvas: { screenToSheet: (point) => point },
        sheetRef: { current: null },
        measureCorner: () => (corner) => ({ x: corner.x, y: corner.y }),
      }),
    { wrapper },
  );
  const click = async (id: string) => {
    await act(async () => {
      await hook.result.current.reverseEdge(id);
    });
  };

  return { world, report, click, reads: () => contractsReads };
}
