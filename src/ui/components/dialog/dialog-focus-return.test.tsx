import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useEffect, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Button } from '@/ui/components/button';
import { Select } from '@/ui/components/select';
import { Dialog, DialogClose } from './dialog';

afterEach(cleanup);

// jsdom не знает этих API, а Radix Select их вызывает.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

// Окно открывается либо выбором пункта Select, либо клавишей «o» (при этом фокус может стоять на body).
function Harness() {
  const [pending, setPending] = useState<string | null>(null);
  const [byKey, setByKey] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'o') {
        setByKey(true);
      }
    };

    document.addEventListener('keydown', onKey);

    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <Select
        label="Type"
        value="a"
        options={[
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
        ]}
        onValueChange={setPending}
      />
      <Dialog
        open={pending !== null || byKey}
        onOpenChange={(next) => {
          if (!next) {
            setPending(null);
            setByKey(false);
          }
        }}
        title="Confirm"
        actions={
          <DialogClose asChild>
            <Button variant="quiet">Cancel</Button>
          </DialogClose>
        }
      />
      <Button>Outside</Button>
    </>
  );
}

describe('Dialog: возврат фокуса на триггер Select', () => {
  it('окно, открытое с body после закрытия списка, не возвращает фокус на прежний триггер', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('combobox', { name: 'Type' });

    trigger.focus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('option'));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document, { key: 'o' });
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).not.toBe(trigger);
  });

  it('в StrictMode Cancel возвращает фокус на триггер Select', async () => {
    render(
      <StrictMode>
        <Harness />
      </StrictMode>,
    );
    const trigger = screen.getByRole('combobox', { name: 'Type' });

    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('option', { name: 'Beta' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('триггер, запомненный при фокусе на пункте, сбрасывается при открытии окна и не возвращается во второй раз', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('combobox', { name: 'Type' });
    const outside = screen.getByRole('button', { name: 'Outside' });
    // До слушателей document доходит только фокус на пункте списка, поэтому единственное, что запомнено, —
    // триггер по этому фокусу; остальные перемещения фокуса его не затирают.
    const hide = (event: FocusEvent) => {
      if (!(event.target as Element).closest('[role="listbox"]')) {
        event.stopPropagation();
      }
    };

    window.addEventListener('focusin', hide, true);

    try {
      trigger.focus();
      await userEvent.keyboard('{ArrowDown}');
      await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('option'));
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());

      outside.focus();
      fireEvent.keyDown(document, { key: 'o' });
      await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(outside));

      outside.blur();
      expect(document.activeElement).toBe(document.body);
      fireEvent.keyDown(document, { key: 'o' });
      await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(document.activeElement).not.toBe(trigger);
    } finally {
      window.removeEventListener('focusin', hide, true);
    }
  });

  it('после unmount слушатель focusin снят тем же обработчиком, что был добавлен', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const { unmount } = render(<Dialog open={false} title="Confirm" />);
    const added = add.mock.calls
      .filter(([type]) => type === 'focusin')
      .map(([, listener]) => listener);

    expect(added).toHaveLength(1);
    unmount();
    const removed = remove.mock.calls
      .filter(([type]) => type === 'focusin')
      .map(([, listener]) => listener);

    expect(removed).toEqual(added);
    add.mockRestore();
    remove.mockRestore();
  });
});
