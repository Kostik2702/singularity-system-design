import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WindowOnlyPart } from '@/common/types/editor/window-only-part';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { initI18n } from '@/i18n';
import { CLOSE_WAIT_LIMIT_MS, createCloseGuard } from './close-guard';
import { CloseGuardDialog } from './close-guard-dialog';

beforeEach(() => initI18n('ru'));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const SCHEMA_ONLY = 'Открытая схема есть только в этом окне: на диск она не записана.';
const CONTRACTS_ONLY = 'Контракты открытой схемы есть только в этом окне: на диск они не записаны.';

/** `write` ends a save that ran under the question; `save` of the work never ends. */
function unsavedPart(part: WindowOnlyPart | null) {
  const disk = { part, error: null as Error | null };
  let endWrites = () => {};
  const work: UnsavedWork = {
    hasUnsavedChanges: () => true,
    lastError: () => disk.error,
    failure: () =>
      disk.error && {
        error: disk.error,
        isContractsOnly: disk.part?.startsWith('contracts') === true,
      },
    windowOnlyPart: () => disk.part,
    onWritesEnd: (listener) => {
      endWrites = listener;

      return () => {};
    },
    flush: async () => {},
    save: () => new Promise<void>(() => {}),
    freeze: () => {},
    unfreeze: () => {},
  };

  function write(left: WindowOnlyPart | null) {
    disk.part = left;
    disk.error = new Error('refused');
    act(() => endWrites());
  }

  return { work, write };
}

async function openQuestion(work: UnsavedWork) {
  const guard = createCloseGuard({ getWork: () => work, isAutosaveOn: () => false });

  render(<CloseGuardDialog guard={guard} />);

  await act(async () => {
    void guard.onCloseRequest({ preventDefault: () => {} });
  });

  return guard;
}

function shown() {
  return {
    title: screen.getByRole('heading').textContent,
    text: screen.getByTestId('close-guard-dialog').textContent,
    error: screen.queryByRole('alert')?.textContent ?? null,
  };
}

describe('the close question for a part that is only in the window', () => {
  it.each([
    {
      language: 'ru',
      part: 'schema',
      title: 'Закрыть окно?',
      text: SCHEMA_ONLY,
    },
    {
      language: 'en',
      part: 'schema',
      title: 'Close the window?',
      text: 'The open diagram exists only in this window: it has not been written to disk.',
    },
    {
      language: 'uk',
      part: 'schema',
      title: 'Закрити вікно?',
      text: 'Відкрита схема є лише в цьому вікні: на диск її не записано.',
    },
    {
      language: 'ru',
      part: 'contracts',
      title: 'Закрыть окно?',
      text: CONTRACTS_ONLY,
    },
    {
      language: 'en',
      part: 'contracts',
      title: 'Close the window?',
      text: 'The contracts of the open diagram exist only in this window: they have not been written to disk.',
    },
    {
      language: 'uk',
      part: 'contracts',
      title: 'Закрити вікно?',
      text: 'Контракти відкритої схеми є лише в цьому вікні: на диск їх не записано.',
    },
  ] as const)('names the $part in $language', async ({ language, part, title, text }) => {
    await initI18n(language);

    await openQuestion(unsavedPart(part).work);

    expect(shown()).toEqual({ title, text, error: null });
  });

  it.each([
    {
      language: 'ru',
      title: 'Закрыть окно?',
      text: `В открытой схеме есть несохранённые правки. ${CONTRACTS_ONLY}`,
    },
    {
      language: 'en',
      title: 'Close the window?',
      text: 'You have unsaved changes in the open diagram. The contracts of the open diagram exist only in this window: they have not been written to disk.',
    },
    {
      language: 'uk',
      title: 'Закрити вікно?',
      text: 'У відкритій схемі є незбережені зміни. Контракти відкритої схеми є лише в цьому вікні: на диск їх не записано.',
    },
  ] as const)('tells of the changes and the contracts in $language', async (expected) => {
    await initI18n(expected.language);

    await openQuestion(unsavedPart('contracts_with_sheet_edit').work);

    expect(shown()).toEqual({ title: expected.title, text: expected.text, error: null });
  });

  it('keeps the words of the changes in the error line beside the contracts', async () => {
    const { work, write } = unsavedPart(null);

    await openQuestion(work);

    write('contracts_with_sheet_edit');

    expect(shown().error).toBe(
      'Не удалось сохранить контракты схемы. Правки остались несохранёнными.',
    );
  });

  it('keeps the two sentences while saving', async () => {
    const guard = await openQuestion(unsavedPart('contracts_with_sheet_edit').work);

    await act(async () => guard.answer('save'));

    expect(shown().text).toBe(`В открытой схеме есть несохранённые правки. ${CONTRACTS_ONLY}`);
  });

  it('changes its words when a save under it leaves another part', async () => {
    const { work, write } = unsavedPart('schema');

    await openQuestion(work);

    write('contracts');

    expect(shown()).toMatchObject({
      text: CONTRACTS_ONLY,
      error: 'Не удалось сохранить контракты схемы.',
    });
  });

  it('goes back to the words of the changes when no part is only here', async () => {
    const { work, write } = unsavedPart('schema');

    await openQuestion(work);

    write(null);

    expect(shown()).toMatchObject({
      text: 'В открытой схеме есть несохранённые правки.',
      error: 'Не удалось сохранить схему. Правки остались несохранёнными.',
    });
  });

  it('keeps its words while saving and after the question of a long wait', async () => {
    vi.useFakeTimers();
    const guard = await openQuestion(unsavedPart('schema').work);

    await act(async () => guard.answer('save'));
    const saving = shown().text;

    await act(() => vi.advanceTimersByTimeAsync(CLOSE_WAIT_LIMIT_MS));
    const slow = guard.getState().kind;

    await act(async () => guard.answer('wait'));

    expect({ saving, slow, after: shown().text }).toEqual({
      saving: SCHEMA_ONLY,
      slow: 'slow',
      after: SCHEMA_ONLY,
    });
  });
});
