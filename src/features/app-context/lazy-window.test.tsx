import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { LazyWindow } from './lazy-window';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

interface Code {
  body: string;
}
const CODE: Code = { body: 'The window itself' };

/** A code that comes, or does not, when the test says so. One function for all the reads, as an `import()`. */
function source() {
  const reads: { come(): Promise<void>; fail(): Promise<void> }[] = [];
  const load = vi.fn(
    () =>
      new Promise<Code>((resolve, reject) => {
        reads.push({
          come: () => act(async () => resolve(CODE)),
          fail: () => act(async () => reject(new Error('no chunk'))),
        });
      }),
  );

  return { load, read: (index: number) => reads[index]! };
}

/** A screen with the button of a window, a neighbour of it, and a question that may come over everything. */
function Screen({ load, asked = false }: { load(): Promise<Code>; asked?: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      <button>Neighbour</button>
      <LazyWindow open={open} onClose={() => setOpen(false)} title="Export" load={load}>
        {(code) => (
          <Dialog
            open={open}
            onOpenChange={(next) => {
              if (!next) {
                setOpen(false);
              }
            }}
            title="Export"
            actions={<Button>Inside</Button>}
          >
            {code.body}
          </Dialog>
        )}
      </LazyWindow>
      <Dialog open={asked} title="Unsaved changes" actions={<Button>Answer</Button>} />
    </>
  );
}

function opener() {
  return screen.getByRole('button', { name: 'Open', hidden: true });
}

function windowOf() {
  return screen.queryByRole('dialog', { name: 'Export' });
}

function layer() {
  return screen.queryByTestId('window-pending');
}

function refusal() {
  return screen.queryByTestId('window-failed');
}

function retry() {
  return screen.getByRole('button', { name: 'Try again' });
}

function focusOnRetry() {
  return waitFor(() => expect(document.activeElement).toBe(retry()));
}

/** The keydown as the page gets it: false when somebody took it. */
function press(key: string, more: KeyboardEventInit = {}) {
  return fireEvent.keyDown(document.activeElement ?? document.body, { key, ...more });
}

async function refused(loader = source()) {
  render(<Screen load={loader.load} />);
  await userEvent.click(opener());
  await loader.read(0).fail();
  await focusOnRetry();

  return loader;
}

describe('while the code of the window comes', () => {
  it('a layer named by the loading text covers the page and the focus stays on the button', async () => {
    const loader = source();

    render(<Screen load={loader.load} />);
    await userEvent.click(opener());

    const cover = screen.getByRole('dialog', { name: 'Loading…' });

    expect(cover.getAttribute('aria-modal')).toBe('true');
    expect(cover.parentElement).toBe(document.body);
    expect(windowOf()).toBeNull();
    // a press on the layer must not move the focus to the page
    expect(fireEvent.mouseDown(cover)).toBe(false);
    await userEvent.click(cover);
    expect(document.activeElement).toBe(opener());
    expect(loader.load).toHaveBeenCalledTimes(1);

    await loader.read(0).come();
    expect(layer()).toBeNull();
    expect(windowOf()).not.toBeNull();
  });

  it.each(['Tab', 'Enter', ' '])('the key %j does nothing', async (key) => {
    const loader = source();

    render(<Screen load={loader.load} />);
    await userEvent.click(opener());
    const page = vi.fn();

    window.addEventListener('keydown', page);

    expect(press(key)).toBe(false);
    expect(page).not.toHaveBeenCalled();
    window.removeEventListener('keydown', page);
  });

  it.each([
    ['ctrlKey', { ctrlKey: true }],
    ['metaKey', { metaKey: true }],
  ])('a save with %s goes through to the page', async (_name, modifier) => {
    const loader = source();

    render(<Screen load={loader.load} />);
    await userEvent.click(opener());
    const page = vi.fn();

    window.addEventListener('keydown', page);

    expect(press('s', modifier)).toBe(true);
    expect(page).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', page);
  });

  it('Esc cancels the opening: the code that comes later shows nothing, the next opening reads nothing', async () => {
    const loader = source();

    render(<Screen load={loader.load} />);
    await userEvent.click(opener());

    await userEvent.keyboard('{Escape}');
    expect(layer()).toBeNull();
    await loader.read(0).come();
    expect(windowOf()).toBeNull();
    expect(document.activeElement).toBe(opener());

    await userEvent.click(opener());
    // at once: no layer and no second read
    expect(windowOf()).not.toBeNull();
    expect(layer()).toBeNull();
    expect(loader.load).toHaveBeenCalledTimes(1);
  });

  it('a refusal that comes after Esc shows nothing, and the next opening reads again', async () => {
    const loader = source();

    render(<Screen load={loader.load} />);
    await userEvent.click(opener());
    await userEvent.keyboard('{Escape}');
    await loader.read(0).fail();
    expect(screen.queryByRole('dialog')).toBeNull();

    await userEvent.click(opener());
    expect(loader.load).toHaveBeenCalledTimes(2);
    expect(layer()).not.toBeNull();
  });

  it('closing the window that came returns the focus, and the next opening reads nothing', async () => {
    const loader = source();

    render(<Screen load={loader.load} />);
    await userEvent.click(opener());
    await loader.read(0).come();

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(opener()));
    await userEvent.click(opener());
    expect(windowOf()).not.toBeNull();
    expect(loader.load).toHaveBeenCalledTimes(1);
  });
});

describe('another window is open when the answer comes', () => {
  it.each(['come', 'fail'] as const)(
    'the opening is cancelled: the code %s shows no window over it',
    async (answer) => {
      const loader = source();
      const view = render(<Screen load={loader.load} />);

      await userEvent.click(opener());
      view.rerender(<Screen load={loader.load} asked />);

      await loader.read(0)[answer]();
      expect(screen.getAllByRole('dialog').map((element) => element.textContent)).toEqual([
        expect.stringContaining('Unsaved changes'),
      ]);
      view.rerender(<Screen load={loader.load} />);
      expect(windowOf()).toBeNull();
      expect(refusal()).toBeNull();
    },
  );

  it('its keys are not taken by the layer under it', async () => {
    const loader = source();
    const view = render(<Screen load={loader.load} />);

    await userEvent.click(opener());
    view.rerender(<Screen load={loader.load} asked />);
    const page = vi.fn();

    window.addEventListener('keydown', page);

    press('Tab');
    press('Enter');
    expect(page).toHaveBeenCalledTimes(2);
    window.removeEventListener('keydown', page);
  });
});

describe('the code did not come', () => {
  it('a small window with the title of the window, the reason and two buttons, the focus on "Try again"', async () => {
    await refused();

    const small = screen.getByRole('dialog', { name: 'Export' });

    expect(small.getAttribute('data-testid')).toBe('window-failed');
    expect(small.getAttribute('aria-describedby')).not.toBeNull();
    expect(small.textContent).toContain('Part of the app needed for this window did not load.');
    expect(
      within(small)
        .getAllByRole('button')
        .map((element) => element.textContent),
    ).toEqual(['Close', 'Try again']);
    expect(layer()).toBeNull();
  });

  it.each([
    ['Close', () => userEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['Esc', () => userEvent.keyboard('{Escape}')],
  ])('%s closes it and returns the focus; the next opening reads again', async (_name, close) => {
    const loader = await refused();

    await close();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener()));
    await userEvent.click(opener());
    expect(loader.load).toHaveBeenCalledTimes(2);
  });

  it('"Try again" reads again; a new refusal leaves the window, the focus back on the button', async () => {
    const loader = await refused();

    await userEvent.click(retry());
    expect(loader.load).toHaveBeenCalledTimes(2);
    expect(refusal()).not.toBeNull();
    expect(retry().getAttribute('aria-disabled')).toBe('true');
    screen.getByRole('button', { name: 'Close' }).focus();
    await loader.read(1).fail();

    expect(refusal()).not.toBeNull();
    expect(retry().getAttribute('aria-disabled')).toBe('false');
    await focusOnRetry();
    await userEvent.click(retry());
    expect(loader.load).toHaveBeenCalledTimes(3);
  });

  it('"Try again" that gets the code opens the window, and closing it returns the focus to the opener', async () => {
    const loader = await refused();

    await userEvent.click(retry());
    await loader.read(1).come();

    await waitFor(() => expect(windowOf()?.textContent).toContain('The window itself'));
    expect(refusal()).toBeNull();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(windowOf()!.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener()));
  });

  it('another window that came during "Try again" cancels the opening, at a refusal and at the code', async () => {
    for (const answer of ['come', 'fail'] as const) {
      const loader = source();
      const view = render(<Screen load={loader.load} />);

      await userEvent.click(opener());
      await loader.read(0).fail();
      await focusOnRetry();
      await userEvent.click(retry());
      view.rerender(<Screen load={loader.load} asked />);

      await loader.read(1)[answer]();
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      expect(screen.getByRole('dialog', { name: 'Unsaved changes' })).toBeTruthy();
      view.unmount();
    }
  });

  it.each(['Close', 'Try again'])('a held Enter or space does not press "%s"', async (name) => {
    await refused();
    const button = screen.getByRole('button', { name });

    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button, { key: ' ', repeat: true })).toBe(false);
    // the press itself is not taken
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
  });
});
