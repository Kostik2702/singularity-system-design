import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useEffect, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Button } from '@/ui/components/button';
import { Select } from '@/ui/components/select';
import { Dialog, DialogClose } from './dialog';

afterEach(cleanup);

// `jsdom` lacks these APIs and Radix Select calls them.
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

// The dialog opens from a Select item or with the "o" key, in which case the focus may be on body.
function Harness() {
  const [pending, setPending] = useState<string | null>(null);
  const [isOpenedByKey, setIsOpenedByKey] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'o') {
        setIsOpenedByKey(true);
      }
    };

    document.addEventListener('keydown', onKey);

    return () => document.removeEventListener('keydown', onKey);
  }, []);

  function handleOpenChange(isNext: boolean) {
    if (!isNext) {
      setPending(null);
      setIsOpenedByKey(false);
    }
  }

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
        open={pending !== null || isOpenedByKey}
        onOpenChange={handleOpenChange}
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

describe('Dialog: focus return to the Select trigger', () => {
  it('a dialog opened from body after the list closes does not return focus to the old trigger', async () => {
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

  it('in StrictMode Cancel returns focus to the Select trigger', async () => {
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

  it('a trigger remembered on option focus is reset when the dialog opens and is not returned twice', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('combobox', { name: 'Type' });
    const outside = screen.getByRole('button', { name: 'Outside' });
    // Only the focus on the list item reaches the document listeners, so the trigger is remembered from that focus
    // alone and later focus moves must not overwrite it.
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

  it('after unmount the focusin listener is removed with the same handler that was added', () => {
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
