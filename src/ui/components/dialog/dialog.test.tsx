import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Button } from '@/ui/components/button';
import { Dialog, DialogClose } from './dialog';
import { Controlled } from './fixtures-controlled';
import { FromSelect } from './fixtures-from-select';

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
  it('stays closed until the button is pressed; then shows the title, body and buttons', async () => {
    render(<Example />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete sheet' });

    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText('Body text')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('closes on Esc and returns focus to the button that opened it', async () => {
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

  it('the close button closes the dialog and returns focus', async () => {
    render(<Example />);
    const opener = screen.getByRole('button', { name: 'Open' });

    await userEvent.click(opener);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('Tab and Shift+Tab do not leave the dialog, outside buttons are hidden', async () => {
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

  it('renders without a description and without warnings', async () => {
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

  it('an inline dialog does not trap focus: Tab leaves from the last button, Shift+Tab from the first', async () => {
    render(
      <>
        <Button>Before</Button>
        <Dialog
          isInline
          open
          title="Static"
          description="Shown in place."
          actions={
            <>
              <Button variant="quiet">Cancel</Button>
              <Button variant="primary">Delete</Button>
            </>
          }
        />
        <Button>After</Button>
      </>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Static' });

    expect(dialog.hasAttribute('aria-describedby')).toBe(true);
    expect(document.querySelector('[data-radix-focus-guard]')).toBeNull();

    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Before' }));
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'After' }));
    expect(dialog.contains(document.activeElement)).toBe(false);

    await userEvent.tab({ shift: true });
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Before' }));
  });

  it('an inline dialog is hidden when open=false', () => {
    render(<Dialog isInline open={false} title="Hidden" />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('an inline dialog does not close on Esc when the value is controlled from outside', async () => {
    render(<Dialog isInline open title="Static" />);
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Static' })).toBeTruthy();
  });
});

describe('Dialog without trigger: focus return', () => {
  it('Esc returns focus to the button that opened the dialog', async () => {
    render(<Controlled />);
    const opener = screen.getByRole('button', { name: 'Settings' });

    await userEvent.click(opener);
    expect(screen.getByRole('dialog')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('the action button returns focus to the button that opened the dialog', async () => {
    render(<Controlled />);
    const opener = screen.getByRole('button', { name: 'Settings' });

    await userEvent.click(opener);
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('if the element is removed from the document by the time of closing, there are no errors', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const opener = document.createElement('button');

    document.body.append(opener);
    opener.focus();
    const { rerender } = render(<Dialog open title="Settings" />);

    expect(screen.getByRole('dialog')).toBeTruthy();
    opener.remove();
    rerender(<Dialog open={false} title="Settings" />);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.contains(opener)).toBe(false);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('Dialog opened from a Select option: focus return', () => {
  const closers: [string, () => Promise<unknown>][] = [
    ['Cancel', () => userEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['Esc', () => userEvent.keyboard('{Escape}')],
    ['confirm', () => userEvent.click(screen.getByRole('button', { name: 'Change' }))],
  ];

  it.each(closers)('%s: focus is on the list trigger, not on body', async (_name, close) => {
    render(<FromSelect />);
    const trigger = screen.getByRole('combobox', { name: 'Type' });

    await userEvent.click(trigger);
    const option = screen.getByRole('option', { name: 'Beta' });

    await userEvent.click(option);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    await close();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(option.isConnected).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

describe('Dialog size', () => {
  const inlineProps = { isInline: true, open: true, title: 'T' } as const;

  it('by default the dialog has its former width of 384px (w-96)', () => {
    render(<Dialog {...inlineProps} />);
    const className = screen.getByRole('dialog').className;

    expect(className).toContain('w-96');
    expect(className).not.toContain('w-150');
  });

  it('size="lg" gives 600px (w-150) and keeps max-w-full', () => {
    render(<Dialog {...inlineProps} size="lg" />);
    const className = screen.getByRole('dialog').className;

    expect(className).toContain('w-150');
    expect(className).toContain('max-w-full');
    expect(className).not.toContain('w-96');
  });

  it('size="lg" applies to a dialog in a portal too', async () => {
    render(<Dialog defaultOpen title="T" size="lg" />);
    expect(screen.getByRole('dialog').className).toContain('w-150');
  });
});

describe('Dialog data-testid', () => {
  it('in a portal the marker is on the panel itself (role=dialog)', () => {
    render(<Dialog defaultOpen title="T" data-testid="panel" />);
    expect(screen.getByTestId('panel')).toBe(screen.getByRole('dialog'));
  });

  it('an inline dialog has the marker on the panel too', () => {
    render(<Dialog isInline open title="T" data-testid="panel" />);
    expect(screen.getByTestId('panel')).toBe(screen.getByRole('dialog'));
  });

  it('without the prop the panel has no data-testid', () => {
    render(<Dialog defaultOpen title="T" />);
    expect(screen.getByRole('dialog').hasAttribute('data-testid')).toBe(false);
  });
});

describe('Dialog: a long word and a tall dialog', () => {
  const panels: [string, boolean][] = [
    ['in a portal', false],
    ['inline', true],
  ];

  it.each(panels)('%s: the panel wraps a word that does not fit', (_name, isInline) => {
    render(<Dialog isInline={isInline} open title="T" />);
    const className = screen.getByRole('dialog').className.split(' ');

    expect(className).toContain('break-words');
    // Ordinary words are not broken
    expect(className).not.toContain('break-all');
    expect(className).not.toContain('wrap-anywhere');
  });

  it.each(panels)(
    '%s: the panel is no taller than the screen and scrolls as a whole',
    (_name, isInline) => {
      render(<Dialog isInline={isInline} open title="T" />);
      const className = screen.getByRole('dialog').className.split(' ');

      expect(className).toContain('max-h-full');
      expect(className).toContain('overflow-y-auto');
      // The column does not squeeze its content when the dialog hits the screen height
      expect(className).toContain('*:shrink-0');
    },
  );
});

describe('Dialog: only the body scrolls', () => {
  const props = {
    open: true,
    title: 'T',
    description: 'D',
    actions: <button type="button">OK</button>,
  } as const;
  const classes = (element: Element) => element.className.split(' ');

  it.each([false, true])(
    'without the flag the body sits directly in the panel (inline=%s)',
    (isInline) => {
      render(
        <Dialog {...props} isInline={isInline}>
          <p>body</p>
        </Dialog>,
      );
      const panel = screen.getByRole('dialog');

      expect(screen.getByText('body').parentElement).toBe(panel);
      expect(classes(panel)).toContain('max-h-full');
      expect(classes(panel)).not.toContain('scroll-p-1');
    },
  );

  it.each([false, true])('with the flag the body wrapper scrolls (inline=%s)', (isInline) => {
    render(
      <Dialog {...props} isInline={isInline} isBodyScrollable>
        <p>body</p>
      </Dialog>,
    );
    const panel = screen.getByRole('dialog');
    const body = screen.getByText('body').parentElement!;

    expect(body.parentElement).toBe(panel);
    expect(classes(body)).toEqual(
      expect.arrayContaining(['overflow-y-auto', 'shrink!', 'min-h-20', '-m-1', 'p-1']),
    );
    // The title, the description and the buttons stay outside the scroll, a low window scrolls as a whole
    expect(body.contains(screen.getByText('T'))).toBe(false);
    expect(body.contains(screen.getByText('D'))).toBe(false);
    expect(body.contains(screen.getByRole('button', { name: 'OK' }))).toBe(false);
    expect(classes(panel)).toContain('overflow-y-auto');
    expect(classes(panel)).not.toContain('max-h-full');
    // The focus ring is not clipped also when the whole window scrolls
    expect(classes(panel)).toContain('scroll-p-1');
  });

  it('with the flag and no body there is no empty wrapper', () => {
    render(<Dialog isInline open title="T" isBodyScrollable />);
    expect(screen.getByRole('dialog').querySelector('div')).toBeNull();
  });
});
