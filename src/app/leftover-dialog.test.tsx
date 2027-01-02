import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ProjectOpError } from '@/features/app-context';
import { i18n, initI18n, setLanguage } from '@/i18n';
import { LeftoverDialog } from './leftover-dialog';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

function keepOpen() {}

describe('LeftoverDialog', () => {
  it('shows nothing while no screen has left unsaved work behind', () => {
    render(<LeftoverDialog leftover={null} onClose={keepOpen} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('left-unsaved-dialog')).toBeNull();
  });

  it('tells what was left and why the write failed', () => {
    const error = new ProjectOpError({ code: 'io', path: '/notes/a.json' });

    render(<LeftoverDialog leftover={{ error }} onClose={keepOpen} />);
    expect(screen.getByTestId('left-unsaved-dialog').textContent).toBe(
      i18n.t('closing.leftDescription'),
    );
    const dialog = screen.getByRole('dialog');

    expect(dialog.textContent).toContain(i18n.t('closing.leftTitle'));
    expect(screen.getByRole('alert').textContent).toBe(
      i18n.t('errors.writeFailed', { path: '/notes/a.json' }),
    );
  });

  it('shows no reason for an error that carries no project failure, but still shows the dialog', () => {
    render(<LeftoverDialog leftover={{ error: new Error('boom') }} onClose={keepOpen} />);
    expect(screen.getByTestId('left-unsaved-dialog')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('closes with "Done" and with Escape', async () => {
    const onClose = vi.fn();

    render(<LeftoverDialog leftover={{ error: new Error('boom') }} onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: i18n.t('common.done') }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('LeftoverDialog of a part that was only in the window', () => {
  afterAll(() => setLanguage('en'));

  const cases = [
    {
      language: 'ru',
      part: 'schema',
      title: 'Схема не сохранена',
      text: 'Схему не удалось сохранить при выходе из редактора. На диске её нет.',
    },
    {
      language: 'en',
      part: 'schema',
      title: 'The diagram was not saved',
      text: 'The diagram could not be saved when you left the editor. It is not on disk.',
    },
    {
      language: 'uk',
      part: 'schema',
      title: 'Схему не збережено',
      text: 'Схему не вдалося зберегти під час виходу з редактора. На диску її немає.',
    },
    {
      language: 'ru',
      part: 'contracts',
      title: 'Контракты не сохранены',
      text: 'Контракты схемы не удалось сохранить при выходе из редактора. На диске их нет.',
    },
    {
      language: 'en',
      part: 'contracts',
      title: 'The contracts were not saved',
      text: "The diagram's contracts could not be saved when you left the editor. They are not on disk.",
    },
    {
      language: 'uk',
      part: 'contracts',
      title: 'Контракти не збережено',
      text: 'Контракти схеми не вдалося зберегти під час виходу з редактора. На диску їх немає.',
    },
    {
      language: 'ru',
      part: 'contracts_with_sheet_edit',
      title: 'Правки не сохранены',
      text: 'Последние правки не удалось сохранить при выходе из редактора. Контракты схемы не удалось сохранить при выходе из редактора. На диске их нет.',
    },
    {
      language: 'en',
      part: 'contracts_with_sheet_edit',
      title: 'Changes were not saved',
      text: "The last changes could not be saved when you left the editor. The diagram's contracts could not be saved when you left the editor. They are not on disk.",
    },
    {
      language: 'uk',
      part: 'contracts_with_sheet_edit',
      title: 'Зміни не збережено',
      text: 'Останні зміни не вдалося зберегти під час виходу з редактора. Контракти схеми не вдалося зберегти під час виходу з редактора. На диску їх немає.',
    },
  ] as const;

  for (const { language, part, title, text } of cases) {
    it(`names the ${part} in ${language}`, async () => {
      await setLanguage(language);

      render(
        <LeftoverDialog
          leftover={{ error: new Error('boom'), windowOnlyPart: part }}
          onClose={keepOpen}
        />,
      );

      const shown = {
        title: screen.getByRole('heading').textContent,
        text: screen.getByTestId('left-unsaved-dialog').textContent,
      };

      expect(shown).toEqual({ title, text });
    });
  }
});
