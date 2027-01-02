import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LeaveQuestion } from '@/common/types/features/editor/session/project-session';
import { errorReason } from '@/features/app-context';
import { i18n, initI18n } from '@/i18n';
import { ProjectOpError } from './errors';
import { LeaveDialog } from './leave-dialog';

afterEach(cleanup);

function showLeaveDialog(question: LeaveQuestion) {
  render(<LeaveDialog question={question} onAnswer={vi.fn()} />);
}

describe('the leave question for a part that is only in the window', () => {
  const error = new ProjectOpError({ code: 'io', path: '/p/x.json' });
  const shown = () => ({
    title: screen.getByRole('heading').textContent,
    text: screen.getByTestId('leave-dialog-text').textContent,
  });

  it.each([
    {
      language: 'ru',
      part: 'schema',
      title: 'Сохранить схему?',
      text: 'Схема «Alpha» есть только в этом окне: на диск она не записана.',
      failed: 'Не удалось сохранить схему.',
    },
    {
      language: 'en',
      part: 'schema',
      title: 'Save the diagram?',
      text: 'Diagram “Alpha” exists only in this window: it has not been written to disk.',
      failed: 'Could not save the diagram.',
    },
    {
      language: 'uk',
      part: 'schema',
      title: 'Зберегти схему?',
      text: 'Схема «Alpha» є лише в цьому вікні: на диск її не записано.',
      failed: 'Не вдалося зберегти схему.',
    },
    {
      language: 'ru',
      part: 'contracts',
      title: 'Сохранить контракты?',
      text: 'Контракты схемы «Alpha» есть только в этом окне: на диск они не записаны.',
      failed: 'Не удалось сохранить контракты схемы.',
    },
    {
      language: 'en',
      part: 'contracts',
      title: 'Save the contracts?',
      text: 'The contracts of diagram “Alpha” exist only in this window: they have not been written to disk.',
      failed: "Could not save the diagram's contracts.",
    },
    {
      language: 'uk',
      part: 'contracts',
      title: 'Зберегти контракти?',
      text: 'Контракти схеми «Alpha» є лише в цьому вікні: на диск їх не записано.',
      failed: 'Не вдалося зберегти контракти схеми.',
    },
  ] as const)('names the $part in $language', async ({ language, part, title, text, failed }) => {
    await initI18n(language);
    const hasRefusedContracts = part === 'contracts';

    showLeaveDialog({ name: 'Alpha', error, windowOnlyPart: part, hasRefusedContracts });

    expect(shown()).toEqual({ title, text });
    // The reason follows the first sentence at once: nothing is said of changes
    expect(screen.getByRole('alert').textContent).toBe(`${failed} ${errorReason(i18n.t, error)}`);
  });

  it.each([
    {
      language: 'ru',
      title: 'Сохранить изменения?',
      text: 'В схеме «Alpha» есть несохранённые правки. Контракты схемы «Alpha» есть только в этом окне: на диск они не записаны.',
    },
    {
      language: 'en',
      title: 'Save changes?',
      text: 'Diagram “Alpha” has unsaved changes. The contracts of diagram “Alpha” exist only in this window: they have not been written to disk.',
    },
    {
      language: 'uk',
      title: 'Зберегти зміни?',
      text: 'У схемі «Alpha» є незбережені зміни. Контракти схеми «Alpha» є лише в цьому вікні: на диск їх не записано.',
    },
  ] as const)('tells of the changes and the contracts in $language', async (expected) => {
    await initI18n(expected.language);

    showLeaveDialog({
      name: 'Alpha',
      error,
      windowOnlyPart: 'contracts_with_sheet_edit',
      hasRefusedContracts: true,
    });

    expect(shown()).toEqual({ title: expected.title, text: expected.text });
    expect(screen.getByRole('alert').textContent).toBe(
      `${i18n.t('closing.failedContracts')} ${errorReason(i18n.t, error)}`,
    );
  });

  it('has no error line without an error', async () => {
    await initI18n('ru');

    showLeaveDialog({ name: 'Alpha', error: null, windowOnlyPart: 'schema' });

    expect(screen.queryByRole('alert')).toBeNull();
  });
});
