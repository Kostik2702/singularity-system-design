import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { UnsavedWork } from '@/common/types/features/app-context/app-context';
import { ProjectOpError } from '@/features/app-context';
import { initI18n, setLanguage } from '@/i18n';
import { createCloseGuard } from './close-guard';
import { CloseGuardDialog } from './close-guard-dialog';

beforeAll(() => initI18n('en'));

afterEach(async () => {
  cleanup();
  await setLanguage('en');
});

const EXPLANATION = {
  ru: 'Файл контрактов развёрнутой связи уже записан, а схема — нет. Уйти без сохранения нельзя: направление связи и её контрактов разойдётся. «Сохранить» повторит запись схемы.',
  en: 'The contracts file of the reversed edge is already written, but the diagram is not. You cannot leave without saving: the direction of the edge and of its contracts would no longer match. “Save” will retry writing the diagram.',
  uk: 'Файл контрактів розвернутого зв’язку вже записано, а схему — ні. Піти без збереження не можна: напрям зв’язку та його контрактів розійдеться. «Зберегти» повторить запис схеми.',
};

/** Work whose schema write keeps failing; `hasHalfSavedLink` says one file of a linked step is already written. */
function work({
  isHalfSaved,
  error = null,
}: {
  isHalfSaved: boolean;
  error?: Error | null;
}): UnsavedWork {
  return {
    hasUnsavedChanges: () => true,
    lastError: () => error,
    hasHalfSavedLink: () => isHalfSaved,
    flush: async () => {},
    save: async () => {},
    freeze: vi.fn(),
    unfreeze: vi.fn(),
  };
}

async function open(
  unsaved: UnsavedWork,
  { isAutosaveOn = false }: { isAutosaveOn?: boolean } = {},
) {
  const guard = createCloseGuard({ getWork: () => unsaved, isAutosaveOn: () => isAutosaveOn });

  render(<CloseGuardDialog guard={guard} />);
  const request = { preventDefault: vi.fn() };
  const done = guard.onCloseRequest(request);

  await screen.findByTestId('close-guard-dialog');

  return { guard, request, done };
}

describe('CloseGuardDialog with half of a linked step on disk', () => {
  it('two buttons, the usual title and text, the explanation under the text', async () => {
    const { guard, done } = await open(work({ isHalfSaved: true }));
    const dialog = screen.getByRole('dialog');

    expect(
      within(dialog)
        .getAllByRole('button')
        .map((element) => element.textContent),
    ).toEqual(['Cancel', 'Save']);
    expect(screen.queryByTestId('close-guard-discard')).toBeNull();
    expect(within(dialog).getByText('Close the window?')).toBeTruthy();
    expect(screen.getByTestId('close-guard-dialog').textContent).toBe(
      'You have unsaved changes in the open diagram.',
    );
    const linked = screen.getByTestId('close-guard-linked');

    expect(linked.textContent).toBe(EXPLANATION.en);
    expect(
      screen.getByTestId('close-guard-dialog').compareDocumentPosition(linked) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // the explanation is part of the description of the dialog
    const described = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');

    expect(described?.contains(linked)).toBe(true);
    expect(described?.contains(screen.getByTestId('close-guard-dialog'))).toBe(true);
    guard.answer('cancel');
    await done;
  });

  it.each(['ru', 'uk'] as const)('the text in %s is the one of the mockup', async (language) => {
    await setLanguage(language);
    const { guard, done } = await open(work({ isHalfSaved: true }));

    expect(screen.getByTestId('close-guard-linked').textContent).toBe(EXPLANATION[language]);
    guard.answer('cancel');
    await done;
  });

  it('the focus is on "Save"', async () => {
    const { guard, done } = await open(work({ isHalfSaved: true }));

    expect(document.activeElement).toBe(screen.getByTestId('close-guard-save'));
    guard.answer('cancel');
    await done;
  });

  it('Esc is "Cancel": the window stays', async () => {
    const { request, done } = await open(work({ isHalfSaved: true }));

    await userEvent.keyboard('{Escape}');
    await done;
    expect(request.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('a "discard" that does not come from the button does not close the window', async () => {
    const unsaved = work({ isHalfSaved: true });
    const { guard, request, done } = await open(unsaved);

    act(() => guard.answer('discard'));
    expect(guard.getState().open).toBe(true);
    expect(unsaved.freeze).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('close-guard-cancel'));
    await done;
    expect(request.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('a failed write: the reason in the alert, the explanation stays, still no "Don\'t save"', async () => {
    const error = new ProjectOpError({ code: 'io', path: '/p/a.json' });
    const { guard, done } = await open(work({ isHalfSaved: true, error }), { isAutosaveOn: true });
    const alert = screen.getByRole('alert');

    expect(alert.textContent).toContain('Could not save the diagram.');
    expect(screen.getByTestId('close-guard-linked').textContent).toBe(EXPLANATION.en);
    expect(screen.queryByTestId('close-guard-discard')).toBeNull();
    guard.answer('cancel');
    await done;
  });
});

describe('CloseGuardDialog without the flag', () => {
  it('three buttons, no explanation', async () => {
    const { guard, done } = await open(work({ isHalfSaved: false }));

    expect(
      within(screen.getByRole('dialog'))
        .getAllByRole('button')
        .map((element) => element.textContent),
    ).toEqual(['Cancel', "Don't save", 'Save']);
    expect(screen.queryByTestId('close-guard-linked')).toBeNull();
    guard.answer('cancel');
    await done;
  });
});

describe('what the window says was not saved (SSD-943)', () => {
  const CONTRACTS = {
    ru: 'Не удалось сохранить контракты схемы. Правки остались несохранёнными.',
    en: "Could not save the diagram's contracts. The changes are still unsaved.",
    uk: 'Не вдалося зберегти контракти схеми. Зміни залишилися незбереженими.',
  };
  const SCHEMA_EN = 'Could not save the diagram. The changes are still unsaved.';

  const at = (path: string) => new ProjectOpError({ code: 'io', path });

  /** The last refusal is that of the contracts; `isOfContracts`: they alone were refused. */
  const refused = ({
    isOfContracts,
    isHalfSaved = false,
  }: {
    isOfContracts: boolean;
    isHalfSaved?: boolean;
  }): UnsavedWork => {
    const last = at('/p/x.contracts.json');
    const error = isOfContracts ? last : at('/p/x.json');

    return {
      ...work({ isHalfSaved, error: last }),
      failure: () => ({ error, isContractsOnly: isOfContracts }),
    };
  };

  it.each(['ru', 'en', 'uk'] as const)('the contracts alone, in %s', async (language) => {
    await setLanguage(language);
    const { guard, done } = await open(refused({ isOfContracts: true }), { isAutosaveOn: true });

    expect(screen.getByRole('alert').textContent).toContain(`${CONTRACTS[language]} `);
    expect(screen.getByRole('alert').textContent).toContain('/p/x.contracts.json');
    guard.answer('cancel');
    await done;
  });

  it('both files: the diagram and its file', async () => {
    const { guard, done } = await open(refused({ isOfContracts: false }), { isAutosaveOn: true });

    expect(screen.getByRole('alert').textContent).toContain(`${SCHEMA_EN} `);
    expect(screen.getByRole('alert').textContent).toContain('/p/x.json');
    expect(screen.getByRole('alert').textContent).not.toContain('x.contracts.json');
    expect(guard.getState()).not.toHaveProperty('hasRefusedContracts');
    guard.answer('cancel');
    await done;
  });

  it('half of a reversal on disk: the words of the diagram, the reason as it is', async () => {
    const { guard, done } = await open(refused({ isOfContracts: true, isHalfSaved: true }), {
      isAutosaveOn: true,
    });

    expect(screen.getByRole('alert').textContent).toContain(`${SCHEMA_EN} `);
    expect(screen.getByRole('alert').textContent).toContain('/p/x.contracts.json');
    guard.answer('cancel');
    await done;
  });
});
