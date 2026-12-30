import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n, initI18n, setLanguage } from '@/i18n';
import { ProjectOpError } from './errors';
import { LeaveDialog } from './leave-dialog';

afterEach(cleanup);

async function setup(
  question: Parameters<typeof LeaveDialog>[0]['question'],
  language: 'ru' | 'en' | 'uk' = 'ru',
) {
  await initI18n(language);
  await setLanguage(language);
  const onAnswer = vi.fn();

  render(<LeaveDialog question={question} onAnswer={onAnswer} />);

  return { onAnswer, user: userEvent.setup() };
}

const EXPLANATION = {
  ru: 'Файл контрактов развёрнутой связи уже записан, а схема — нет. Уйти без сохранения нельзя: направление связи и её контрактов разойдётся. «Сохранить» повторит запись схемы.',
  en: 'The contracts file of the reversed edge is already written, but the diagram is not. You cannot leave without saving: the direction of the edge and of its contracts would no longer match. “Save” will retry writing the diagram.',
  uk: 'Файл контрактів розвернутого зв’язку вже записано, а схему — ні. Піти без збереження не можна: напрям зв’язку та його контрактів розійдеться. «Зберегти» повторить запис схеми.',
};

describe('LeaveDialog with half of a linked step on disk', () => {
  it('two buttons, the usual title and text, the explanation under the text', async () => {
    await setup({ name: 'Alpha', error: null, hasHalfSavedLink: true });
    const dialog = screen.getByTestId('leave-dialog');

    expect(
      within(dialog)
        .getAllByRole('button')
        .map((element) => element.textContent),
    ).toEqual(['Отмена', 'Сохранить']);
    expect(screen.queryByTestId('leave-discard')).toBeNull();
    expect(within(dialog).getByText('Сохранить изменения?')).toBeTruthy();
    expect(screen.getByTestId('leave-dialog-text').textContent).toBe(
      'В схеме «Alpha» есть несохранённые правки.',
    );
    const linked = screen.getByTestId('leave-dialog-linked');

    expect(linked.textContent).toBe(EXPLANATION.ru);
    expect(
      screen.getByTestId('leave-dialog-text').compareDocumentPosition(linked) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('the explanation is part of the description of the dialog', async () => {
    await setup({ name: 'Alpha', error: null, hasHalfSavedLink: true });
    const dialog = screen.getByRole('dialog');
    const described = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');

    expect(described).not.toBeNull();
    expect(described?.contains(screen.getByTestId('leave-dialog-linked'))).toBe(true);
    expect(described?.contains(screen.getByTestId('leave-dialog-text'))).toBe(true);
  });

  it.each(['ru', 'en', 'uk'] as const)(
    'the text in %s is the one of the mockup',
    async (language) => {
      await setup({ name: 'Alpha', error: null, hasHalfSavedLink: true }, language);
      expect(screen.getByTestId('leave-dialog-linked').textContent).toBe(EXPLANATION[language]);
      await setLanguage('ru');
    },
  );

  it('the focus is on "Save"', async () => {
    await setup({ name: 'Alpha', error: null, hasHalfSavedLink: true });
    expect(document.activeElement).toBe(screen.getByTestId('leave-save'));
  });

  it('Esc is "Cancel", "Save" is "save", and nothing else is answered', async () => {
    const { onAnswer, user } = await setup({ name: 'Alpha', error: null, hasHalfSavedLink: true });

    await user.click(screen.getByTestId('leave-save'));
    expect(onAnswer).toHaveBeenLastCalledWith('save');
    await user.keyboard('{Escape}');
    expect(onAnswer).toHaveBeenLastCalledWith('cancel');
    expect(onAnswer).toHaveBeenCalledTimes(2);
  });

  it('a failed write: the reason in the alert, and the explanation stays, still no "Don\'t save"', async () => {
    await setup({
      name: 'Alpha',
      error: new ProjectOpError({ code: 'io', path: '/p/a.json' }),
      hasHalfSavedLink: true,
    });
    const dialog = screen.getByTestId('leave-dialog');

    expect(within(dialog).getByRole('alert').textContent).toContain('Не удалось сохранить схему.');
    expect(screen.getByTestId('leave-dialog-linked').textContent).toBe(EXPLANATION.ru);
    expect(screen.queryByTestId('leave-discard')).toBeNull();
  });
});

describe('LeaveDialog without the flag', () => {
  it.each([undefined, false])(
    'flag %s: three buttons, no explanation',
    async (hasHalfSavedLink) => {
      await setup({ name: 'Alpha', error: null, hasHalfSavedLink });
      expect(
        within(screen.getByTestId('leave-dialog'))
          .getAllByRole('button')
          .map((element) => element.textContent),
      ).toEqual(['Отмена', 'Не сохранять', 'Сохранить']);
      expect(screen.queryByTestId('leave-dialog-linked')).toBeNull();
      expect(i18n.language).toBe('ru');
    },
  );
});
