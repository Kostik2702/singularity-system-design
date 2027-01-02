// The screen of the editor fell, its last write is over: the window names what was not on disk at that moment.
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LeftoverDialog } from '@/app/leftover-dialog';
import { useUnsavedWorkRegistry } from '@/app/use-unsaved-work-registry';
import { initI18n, setLanguage } from '@/i18n';
import {
  CONTRACTS_PATH_X,
  NEWER_CONTRACTS,
  OTHER_CONTRACTS,
  OTHER_SHEET,
  SHEET,
  cleanUp,
  createCall,
  editPart,
  enterRoom,
  lay,
  sourceOfEdge,
  undo,
  writtenNames,
} from '@tests/editor/undo-after-refusal/support';
import type { Room } from '@tests/editor/undo-after-refusal/support';
import {
  BOTH_FOREIGN,
  refuseBoth,
  refuseContracts,
  refuseSheet,
} from '@tests/editor/only-copy-question/support';
import type { MakeRoom } from '@tests/editor/only-copy-question/support';
import { BAR, LEFT, barOf, mendDisk, refuseWrites, stay, writeHalf } from './support';

beforeEach(() => initI18n('ru'));

afterEach(async () => {
  cleanup();
  await cleanUp();
  await initI18n('en');
});

/** The application around the screen: what it keeps when the screen is gone. */
function openApplication() {
  const { result } = renderHook(() => useUnsavedWorkRegistry());
  const view = render(<LeftoverDialog leftover={null} onClose={result.current.dismissLeftover} />);

  return {
    /** The teardown of the fallen screen in its order: the session first, then its work. */
    async fall({ session }: Room) {
      act(() => result.current.setUnsavedWork(session.unsavedWork));

      await act(async () => {
        session.dispose();
        result.current.setUnsavedWork(null);
        await Promise.all(result.current.getDeparting());
      });
    },
    dismiss: () => act(() => result.current.dismissLeftover()),
    /** What the window says now; the window that stood before is drawn anew. */
    shown: () => {
      view.rerender(
        <LeftoverDialog
          leftover={result.current.leftover}
          onClose={result.current.dismissLeftover}
        />,
      );

      return windowShown();
    },
  };
}

function windowShown() {
  const text = screen.queryByTestId('left-unsaved-dialog');

  if (text === null) {
    return null;
  }

  return { title: screen.getByRole('heading').textContent, text: text.textContent };
}

async function shownAfterFall(room: Room) {
  const application = openApplication();

  await application.fall(room);

  return application.shown();
}

async function diskRefusesSheet() {
  const room = await enterRoom({ autosave: true });

  refuseWrites(room, SHEET);
  editPart(room, 'sheet');

  return room;
}

async function firstContractUndone() {
  const room = await enterRoom({ file: null });

  await lay(room, { [CONTRACTS_PATH_X]: NEWER_CONTRACTS });
  room.dispatch({ type: 'addContract', edgeId: 'e1', contract: createCall('c1') });
  await room.save();
  undo(room);

  return room;
}

async function halfWritten() {
  const room = await enterRoom();

  await writeHalf(room);

  return room;
}

describe('everything is on disk, or there is nothing to lose: the window of the changes', () => {
  it.each<[string, MakeRoom]>([
    ['the disk refuses the sheet', diskRefusesSheet],
    ['the first contract is refused and undone', firstContractUndone],
    ['half of a reversal, the disk refuses the other half', halfWritten],
  ])('%s', async (_, make) => {
    expect(await shownAfterFall(await make())).toEqual(LEFT.changes);
  });
});

describe('the window speaks of the moment of the fall, not of the refusal before it', () => {
  it('a node is renamed after the bar about the contracts', async () => {
    const room = await refuseContracts();

    await stay(room);
    expect(barOf(room)).toBe(BAR.contracts);
    editPart(room, 'sheet');

    expect(await shownAfterFall(room)).toEqual(LEFT.both);
  });

  it('the last write is the first: the disk refuses the sheet, a foreign file the contracts', async () => {
    const room = await enterRoom({ autosave: true });

    await lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS });
    refuseWrites(room, SHEET);
    editPart(room, 'contracts');
    editPart(room, 'sheet');

    expect(await shownAfterFall(room)).toEqual(LEFT.both);
  });

  it('the sheet was written by the save before the fall', async () => {
    const room = await refuseBoth();

    await stay(room);
    await lay(room, { [SHEET]: null });
    await room.save();

    expect(await shownAfterFall(room)).toEqual(LEFT.contracts);
  });

  it('the sheet is written by the very last write', async () => {
    const room = await enterRoom({ autosave: true });

    await lay(room, BOTH_FOREIGN);
    editPart(room, 'sheet');
    editPart(room, 'contracts');
    await room.open().persistence.flush();
    expect(room.open().persistence.windowOnlyPart).toBe('schema');
    await lay(room, { [SHEET]: null });

    expect(await shownAfterFall(room)).toEqual(LEFT.contracts);
    expect(await writtenNames(room)).toContain('mine');
  });
});

describe('half of a reversal was on disk, and the last write added the other', () => {
  async function halfThenMended() {
    const room = await halfWritten();

    expect(await sourceOfEdge(room)).toBe('n_1');
    mendDisk(room);
    room.autosave(true);

    return room;
  }

  it('nothing is lost: no window', async () => {
    const room = await halfThenMended();

    expect(await shownAfterFall(room)).toBeNull();
    expect(await sourceOfEdge(room)).toBe('n_2');
  });

  it('a save added it, then the contracts are refused: the window speaks of them', async () => {
    const room = await halfThenMended();

    await room.save();
    await lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS });
    editPart(room, 'contracts');
    const shown = await shownAfterFall(room);

    expect({ shown, source: await sourceOfEdge(room) }).toEqual({
      shown: LEFT.contracts,
      source: 'n_2',
    });
  });

  it('the contracts are refused before the other half: the words of the changes', async () => {
    const room = await halfThenMended();

    await lay(room, { [CONTRACTS_PATH_X]: OTHER_CONTRACTS });
    editPart(room, 'contracts');
    const shown = await shownAfterFall(room);

    expect({ shown, source: await sourceOfEdge(room) }).toEqual({
      shown: LEFT.changes,
      source: 'n_1',
    });
  });
});

describe('the screen falls twice', () => {
  it.each([
    ['the first window was closed', { isClosed: true }],
    ['the first window still stands', { isClosed: false }],
  ])('each loss has its own words: %s', async (_, { isClosed }) => {
    const application = openApplication();
    const first = await refuseContracts();

    await application.fall(first);
    const firstShown = application.shown();

    if (isClosed) {
      application.dismiss();
      expect(application.shown()).toBeNull();
    }

    await application.fall(await refuseSheet());

    expect([firstShown, application.shown()]).toEqual([LEFT.contracts, LEFT.schema]);
  });

  it('the second fall loses only an edit: no word of the contracts is left', async () => {
    const application = openApplication();

    await application.fall(await refuseContracts());
    await application.fall(await diskRefusesSheet());

    expect(application.shown()).toEqual(LEFT.changes);
  });
});

it('the language changes under the open window', async () => {
  const application = openApplication();
  const room = await enterRoom({ autosave: true });

  await lay(room, { [SHEET]: OTHER_SHEET });
  editPart(room, 'sheet');
  await application.fall(room);
  const before = application.shown();

  await act(() => setLanguage('en'));
  const inEnglish = windowShown();

  await act(() => setLanguage('uk'));

  expect([before, inEnglish, windowShown()]).toEqual([
    LEFT.schema,
    {
      title: 'The diagram was not saved',
      text: 'The diagram could not be saved when you left the editor. It is not on disk.',
    },
    {
      title: 'Схему не збережено',
      text: 'Схему не вдалося зберегти під час виходу з редактора. На диску її немає.',
    },
  ]);
});
