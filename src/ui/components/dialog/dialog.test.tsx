import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../button';
import { Dialog, DialogClose } from './dialog';

afterEach(cleanup);

function Example({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) {
  return (
    <>
      <Button>Outside</Button>
      <Dialog
        onOpenChange={onOpenChange}
        trigger={<Button>Open</Button>}
        title="Delete sheet"
        description="This cannot be undone."
        actions={
          <>
            <DialogClose asChild>
              <Button variant="quiet">Cancel</Button>
            </DialogClose>
            <Button variant="primary">Delete</Button>
          </>
        }
      >
        <p>Body text</p>
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('закрыт, пока не нажата кнопка; потом показывает заголовок, тело и кнопки', async () => {
    render(<Example />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete sheet' });
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText('Body text')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('закрывается по Esc и возвращает фокус на открывшую кнопку', async () => {
    const onOpenChange = vi.fn();
    render(<Example onOpenChange={onOpenChange} />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(opener);
    expect(screen.getByRole('dialog')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('закрывающая кнопка закрывает окно и возвращает фокус', async () => {
    render(<Example />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(opener);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('Tab и Shift+Tab не выходят из окна, внешние кнопки скрыты', async () => {
    render(
      <>
        <Button>Before</Button>
        <Dialog
          trigger={<Button>Open</Button>}
          title="Form"
          actions={
            <>
              <DialogClose asChild>
                <Button variant="quiet">Cancel</Button>
              </DialogClose>
              <Button variant="primary">Save</Button>
            </>
          }
        >
          <input aria-label="Name" />
        </Dialog>
        <Button>After</Button>
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    const dialog = screen.getByRole('dialog');
    expect(screen.queryByRole('button', { name: 'Before' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'After' })).toBeNull();
    for (let i = 0; i < 7; i++) {
      await userEvent.tab();
      expect(dialog.contains(document.activeElement), `Tab ${i}`).toBe(true);
    }
    for (let i = 0; i < 7; i++) {
      await userEvent.tab({ shift: true });
      expect(dialog.contains(document.activeElement), `Shift+Tab ${i}`).toBe(true);
    }
  });

  it('без описания рендерится без предупреждений', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Dialog defaultOpen title="Only title" />);
    expect(
      screen.getByRole('dialog', { name: 'Only title' }).hasAttribute('aria-describedby'),
    ).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    warn.mockRestore();
    error.mockRestore();
  });

  it('inline-окно не закрывается по Esc, если значение управляется снаружи', async () => {
    render(<Dialog inline open title="Static" />);
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Static' })).toBeTruthy();
  });
});
