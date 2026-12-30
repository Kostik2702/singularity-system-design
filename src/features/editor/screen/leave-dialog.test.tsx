import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { ProjectOpError } from './errors';
import { LeaveDialog } from './leave-dialog';

beforeEach(() => initI18n('ru'));
afterEach(cleanup);

function setup(question: Parameters<typeof LeaveDialog>[0]['question']) {
  const onAnswer = vi.fn();
  const view = render(<LeaveDialog question={question} onAnswer={onAnswer} />);

  return { onAnswer, user: userEvent.setup(), ...view };
}

describe('LeaveDialog', () => {
  it('no question, no dialog', () => {
    setup(null);
    expect(screen.queryByTestId('leave-dialog')).toBeNull();
  });

  it('the title, the text with the schema name and three buttons in the window-closing order', () => {
    setup({ name: 'Alpha', error: null });
    const dialog = screen.getByTestId('leave-dialog');

    expect(within(dialog).getByText('Сохранить изменения?')).toBeTruthy();
    expect(screen.getByTestId('leave-dialog-text').textContent).toBe(
      'В схеме «Alpha» есть несохранённые правки.',
    );
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((element) => element.textContent),
    ).toEqual(['Отмена', 'Не сохранять', 'Сохранить']);
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it.each([
    ['leave-cancel', 'cancel'],
    ['leave-discard', 'discard'],
    ['leave-save', 'save'],
  ] as const)('the %s button answers "%s" once', async (id, answer) => {
    const { onAnswer, user } = setup({ name: 'Alpha', error: null });

    await user.click(screen.getByTestId(id));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith(answer);
  });

  it('Esc is "Cancel", and only it', async () => {
    const { onAnswer, user } = setup({ name: 'Alpha', error: null });

    await user.keyboard('{Escape}');
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith('cancel');
  });

  it('a write error shows the error text in the dialog, not just the title', () => {
    setup({ name: 'Alpha', error: new ProjectOpError({ code: 'io', path: '/p/a.json' }) });
    const alert = within(screen.getByTestId('leave-dialog')).getByRole('alert');

    expect(alert.textContent).toContain('Не удалось сохранить схему.');
    expect(alert.textContent?.length).toBeGreaterThan('Не удалось сохранить схему.'.length);
  });

  it('an error without a reason gives the general text', () => {
    setup({ name: 'Alpha', error: new Error('boom') });
    const alert = within(screen.getByTestId('leave-dialog')).getByRole('alert');

    expect(alert.textContent).toBe('Не удалось сохранить схему. Правки остались несохранёнными.');
  });
});

describe('LeaveDialog: what was not written', () => {
  const error = new ProjectOpError({ code: 'io', path: '/p/x.contracts.json' });
  const said = () => screen.getByRole('alert').textContent;

  it('contracts only: about the contracts', () => {
    setup({ name: 'Alpha', error, hasRefusedContracts: true });
    expect(said()).toContain(
      'Не удалось сохранить контракты схемы. Правки остались несохранёнными. ',
    );
    expect(said()).toContain('/p/x.contracts.json');
    expect(said()).not.toContain('сохранить схему');
  });

  it('a reversal half written: about the schema', () => {
    setup({ name: 'Alpha', error, hasRefusedContracts: true, hasHalfSavedLink: true });
    expect(said()).toContain('Не удалось сохранить схему. Правки остались несохранёнными. ');
  });

  it('a refusal without a description: only the first phrase', () => {
    setup({ name: 'Alpha', error: new Error('x'), hasRefusedContracts: true });
    expect(said()).toBe('Не удалось сохранить контракты схемы. Правки остались несохранёнными.');
  });
});
