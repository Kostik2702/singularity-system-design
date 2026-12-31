// Both questions as they are drawn: the name goes into the words untouched, and a change of the language
// changes every word of the open question.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloseGuardDialog } from '@/app/close-guard-dialog';
import type { LeaveQuestion } from '@/common/types/features/editor/session/project-session';
import { LeaveDialog } from '@/features/editor/screen/leave-dialog';
import { initI18n, setLanguage } from '@/i18n';
import {
  OTHER_CONTRACTS,
  SHEET,
  cleanUp,
  question,
  refuseThenUndo,
  waitUntil,
} from '@tests/editor/undo-after-refusal/support';
import { say } from '@tests/storage/foreign-file/texts';
import { askToClose, goAway } from './support';

beforeEach(() => initI18n('ru'));

afterEach(async () => {
  cleanup();
  await cleanUp();
  await initI18n('en');
});

function shown() {
  return {
    title: titleOfDialog(),
    text: screen.getByTestId('leave-dialog-text').textContent,
    error: screen.queryByRole('alert')?.textContent ?? null,
  };
}

/** The name of the window for a screen reader. */
function titleOfDialog() {
  const id = screen.getByRole('dialog').getAttribute('aria-labelledby') ?? '';

  return document.getElementById(id)?.textContent;
}

function draw(asked: LeaveQuestion | null) {
  render(<LeaveDialog question={asked} onAnswer={vi.fn()} />);
}

describe('the name of the diagram in the words', () => {
  it.each([
    'quoted «one» and "two"',
    '<b>bold</b> & <script>',
    '{{name}}',
    '$t(closing.save)',
    'constructor',
    '$& $1',
  ])('%s', (name) => {
    draw({ name, error: null, windowOnlyPart: 'contracts' });

    expect(shown()).toEqual({
      title: 'Сохранить контракты?',
      text: `Контракты схемы «${name}» есть только в этом окне: на диск они не записаны.`,
      error: null,
    });
  });
});

it('the language changes under the open question', async () => {
  const room = await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_CONTRACTS } });

  await goAway(room);
  await room.save();
  await waitUntil(() => expect(question(room)?.error).toBeTruthy());
  draw(question(room));
  const path = room.world.path('schemas/x.json');
  const before = shown();

  await act(() => setLanguage('en'));

  expect({ before, after: shown() }).toEqual({
    before: {
      title: 'Сохранить схему?',
      text: 'Схема «x» есть только в этом окне: на диск она не записана.',
      error: `Не удалось сохранить схему. ${say('schemaFileNotThis', 'ru', { path })}`,
    },
    after: {
      title: 'Save the diagram?',
      text: 'Diagram “x” exists only in this window: it has not been written to disk.',
      error: `Could not save the diagram. ${say('schemaFileNotThis', 'en', { path })}`,
    },
  });
});

function shownOnClose() {
  return {
    title: titleOfDialog(),
    text: screen.getByTestId('close-guard-dialog').textContent,
    error: screen.queryByRole('alert')?.textContent ?? null,
  };
}

it('the language changes under the open question about closing', async () => {
  const room = await refuseThenUndo({ part: 'sheet', files: { [SHEET]: OTHER_CONTRACTS } });
  const closing = await askToClose(room);

  closing.guard.answer('save');
  await waitUntil(() => expect(closing.guard.getState().error).toBeTruthy());
  render(<CloseGuardDialog guard={closing.guard} />);
  const path = room.world.path('schemas/x.json');
  const before = shownOnClose();

  await act(() => setLanguage('en'));

  expect({ before, after: shownOnClose() }).toEqual({
    before: {
      title: 'Закрыть окно?',
      text: 'Открытая схема есть только в этом окне: на диск она не записана.',
      error: `Не удалось сохранить схему. ${say('schemaFileNotThis', 'ru', { path })}`,
    },
    after: {
      title: 'Close the window?',
      text: 'The open diagram exists only in this window: it has not been written to disk.',
      error: `Could not save the diagram. ${say('schemaFileNotThis', 'en', { path })}`,
    },
  });
});
