import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ProjectOpError } from '@/features/app-context';
import { i18n, initI18n } from '@/i18n';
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
