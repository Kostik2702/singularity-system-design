import { useEffect, useState } from 'react';
import type { EditorSession } from '@/common/types/features/editor/editor-session';
import type { SavedApartViews } from '@/common/types/features/editor/saved-apart';
import { lacksContracts } from './lacks-contracts';
import { LostBar } from './lost-bar';
import { TextBar } from './text-bar';

/** What stands in place of the code of the bar when it did not load. */
const SAVED_APART_CODE = {
  failed: 'failed',
} as const;

/**
 * The window "saved separately" and the bar of the lost open schema. The bar is always here: its button
 * saves the schema whatever becomes of other code. The code of the window comes with the first loss.
 */
export function useSavedApart(model: EditorSession): SavedApartViews {
  const [code, setCode] = useState<
    typeof import('@/features/editor/screen/saved-apart') | typeof SAVED_APART_CODE.failed | null
  >(null);
  const isLost = model.session !== null && model.removed.has(model.session.schemaId);
  const lostSession = isLost ? model.session : null;
  const returnedId = model.returned[0];
  const isCodeNeeded = isLost || returnedId !== undefined;

  useEffect(() => {
    if (isCodeNeeded && code === null) {
      void import('@/features/editor/screen/saved-apart').then(setCode, () =>
        setCode(SAVED_APART_CODE.failed),
      );
    }
  }, [isCodeNeeded, code]);

  return {
    // one shape whatever the code: the bar that holds the focus is not made anew when it comes
    bar: (
      <>
        {lostSession === null ? null : <LostBar model={model} session={lostSession} />}
        {code === SAVED_APART_CODE.failed && returnedId !== undefined ? (
          <TextBar model={model} id={returnedId} />
        ) : null}
      </>
    ),
    window:
      code !== null && code !== SAVED_APART_CODE.failed ? (
        <code.SavedApartWindow model={model} lacksContracts={lacksContracts} />
      ) : null,
  };
}
