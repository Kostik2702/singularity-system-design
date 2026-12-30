// The list that has just been read takes the focus only when nobody else needs it.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { ProjectsScreen } from './index';

const ROOT = '/projects';

beforeEach(() => {
  initI18n('en');
});
afterEach(cleanup);

async function slowList(names: string[], { isStrict = false }: { isStrict?: boolean } = {}) {
  const storage = new ScriptedStorage(new MemoryStorage());

  await storage.mkdir(ROOT);

  for (const name of names) {
    await createProject(storage, { root: ROOT, name });
  }

  const held = storage.hold('list', ROOT);
  const value = fakeAppContext({ storage, projectsRoot: ROOT });
  const onOpen = vi.fn();
  const view = (
    <AppContextProvider value={value}>
      <ProjectsScreen onOpen={onOpen} />
    </AppContextProvider>
  );

  render(isStrict ? <StrictMode>{view}</StrictMode> : view);

  if (isStrict) {
    // The first run of StrictMode took the hold and was cancelled; the second one reads at once.
    held.release();
  }

  const release = async () => {
    held.release();
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  };

  return { release, onOpen };
}

/** Lets the zero timers of the closing window and of the screen run. */
function settle() {
  return act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
}

function header() {
  return screen.getByTestId('create-project');
}

function nameField() {
  return within(screen.getByRole('dialog')).getByRole<HTMLInputElement>('textbox');
}

describe('SSD-907: focus and the windows above a list being read', () => {
  it.each([[['Alpha']], [[]]])(
    'keeps the typed name and the focus in the open window (%j)',
    async (names) => {
      const user = userEvent.setup();
      const { release } = await slowList(names);

      await user.click(header());
      await user.keyboard('Ab');
      await release();
      await settle();
      expect(document.activeElement).toBe(nameField());
      await user.keyboard('cd');
      expect(nameField().value).toBe('Abcd');
    },
  );

  it('focuses the first row without scrolling the list to it', async () => {
    const { release } = await slowList(['Alpha']);
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');

    await release();
    const row = screen.getByTestId('project-row');

    expect(document.activeElement).toBe(row);
    const call = focus.mock.contexts.indexOf(row);

    expect(focus.mock.calls[call]).toEqual([{ preventScroll: true }]);
    focus.mockRestore();
  });

  it('marks as expanded only the button that opened the window', async () => {
    const user = userEvent.setup();
    const { release } = await slowList([]);

    await release();
    const empty = screen.getByTestId('create-project-empty');
    const top = header();

    await user.click(empty);
    expect(empty.getAttribute('aria-expanded')).toBe('true');
    expect(top.getAttribute('aria-expanded')).toBe('false');
    await user.keyboard('{Escape}');
    await settle();
    expect(empty.getAttribute('aria-expanded')).toBe('false');
  });

  it('leaves the focus the person put on a button', async () => {
    const user = userEvent.setup();
    const { release } = await slowList(['Alpha']);

    await user.tab();
    const gear = document.activeElement;

    expect(gear).not.toBe(document.body);
    await release();
    expect(document.activeElement).toBe(gear);
  });

  it.each(['cancel', 'escape'])(
    'returns the focus to the button after %s and does not move it when the list arrives',
    async (way) => {
      const user = userEvent.setup();
      const { release } = await slowList(['Alpha']);

      await user.click(header());

      if (way === 'cancel') {
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
      } else {
        await user.keyboard('{Escape}');
      }

      await settle();
      expect(document.activeElement).toBe(header());
      await release();
      expect(document.activeElement).toBe(header());
    },
  );

  it('gives a row no focus, not even for a moment, when the window returns it to its button', async () => {
    const user = userEvent.setup();
    const { release } = await slowList(['Alpha']);

    await user.click(header());
    await release();
    const focused = vi.fn();

    screen.getByTestId('project-row').addEventListener('focus', focused);
    await user.keyboard('{Escape}');
    await settle();
    expect(document.activeElement).toBe(header());
    expect(focused).not.toHaveBeenCalled();
  });

  it('returns the focus to the button in StrictMode as well', async () => {
    const user = userEvent.setup();

    await slowList(['Alpha'], { isStrict: true });
    await screen.findByTestId('project-row');
    await user.click(header());
    await user.keyboard('{Escape}');
    await settle();
    expect(document.activeElement).toBe(header());
  });

  it('keeps the window when the button that opened it is gone, then focuses the first row', async () => {
    const user = userEvent.setup();
    const storage = new ScriptedStorage(new MemoryStorage());

    await storage.mkdir('/empty');
    await createProject(storage, { root: ROOT, name: 'Alpha' });
    const view = (root: string) => (
      <AppContextProvider value={fakeAppContext({ storage, projectsRoot: root })}>
        <ProjectsScreen onOpen={vi.fn()} />
      </AppContextProvider>
    );
    const { rerender } = render(view('/empty'));
    const empty = await screen.findByTestId('create-project-empty');
    const held = storage.hold('list', ROOT);

    rerender(view(ROOT));
    await user.click(empty);
    await user.keyboard('Ab');
    held.release();
    const row = await screen.findByTestId('project-row');

    await settle();
    await user.keyboard('cd');
    expect(nameField().value).toBe('Abcd');
    await user.keyboard('{Escape}');
    await settle();
    expect(document.activeElement).toBe(row);
  });
});
