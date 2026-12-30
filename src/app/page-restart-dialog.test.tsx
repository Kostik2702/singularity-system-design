import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePlatform } from '@/features/app-context/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
import { App } from './App';
import { OPEN_PROJECT_KEY } from './page-restart';
import { PageRestartDialog } from './page-restart-dialog';

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
beforeEach(() => {
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const TITLE = 'The app started over';

function button(name: string) {
  return screen.getByRole('button', { name });
}

function stored() {
  return window.sessionStorage.getItem(OPEN_PROJECT_KEY);
}

describe('PageRestartDialog', () => {
  const setup = () => {
    const onBack = vi.fn();
    const onOpen = vi.fn();

    render(<PageRestartDialog open onBack={onBack} onOpen={onOpen} />);

    return { onBack, onOpen };
  };

  it('has the focus on "Open project", which opens', async () => {
    const { onBack, onOpen } = setup();

    expect(document.activeElement).toBe(button('Open project'));
    await userEvent.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('goes back by the quiet button and by Esc, without opening', async () => {
    const { onBack, onOpen } = setup();

    await userEvent.click(button('Back to projects'));
    await userEvent.keyboard('{Escape}');
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('the app after a crashed page', () => {
  const ROOT = '/docs/singularity-system-design';

  async function start() {
    vi.stubGlobal('__TAURI_INTERNALS__', {});
    vi.stubEnv('DEV', false);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const storage = new MemoryStorage();
    const created = await createProject(storage, { root: ROOT, name: 'Alpha' });

    if (!created.ok) {
      throw new Error('seed failed');
    }

    const platform = makePlatform(storage);
    const load = () =>
      render(
        <StrictMode>
          <App platform={async () => platform} />
        </StrictMode>,
      );

    return { load, storage };
  }

  it('records the project on opening it and erases the record on the list', async () => {
    const { load } = await start();

    load();
    await userEvent.click(await screen.findByTestId('project-row'));
    expect(stored()).toContain(ROOT);
    await userEvent.click(await screen.findByRole('button', { name: 'Back to projects' }));
    await screen.findByRole('heading', { name: 'Projects' });
    expect(stored()).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('tells once, and "Open project" returns to the project', async () => {
    const { load } = await start();
    const first = load();

    await userEvent.click(await screen.findByTestId('project-row'));
    const dir = stored();

    first.unmount();

    const second = load();

    expect(await screen.findByRole('dialog', { name: TITLE })).toBeTruthy();
    expect(stored()).toBeNull();
    await userEvent.click(button('Open project'));
    expect(await screen.findByTestId('editor-no-sheet')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(stored()).toBe(dir);
    second.unmount();

    window.sessionStorage.clear();
    load();
    await screen.findByRole('heading', { name: 'Projects' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['"Back to projects"', () => userEvent.click(button('Back to projects'))],
    ['Esc', () => userEvent.keyboard('{Escape}')],
  ])(
    'keeps the focus when the list arrives under it; %s gives it to the list',
    async (_n, close) => {
      const { load, storage } = await start();

      window.sessionStorage.setItem(OPEN_PROJECT_KEY, `${ROOT}/Alpha`);
      // Slow enough for the window to be there first.
      storage.setDelay(30);
      load();
      await screen.findByRole('dialog', { name: TITLE });
      // The list arrives after the window is open.
      expect(screen.queryByTestId('project-row')).toBeNull();
      const row = await screen.findByTestId('project-row');

      expect(document.activeElement).toBe(button('Open project'));
      await close();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      // Radix returns the focus in a timeout after the window is gone.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(document.activeElement).toBe(row);
    },
  );

  it('does not come back after "Back to projects"', async () => {
    const { load } = await start();

    window.sessionStorage.setItem(OPEN_PROJECT_KEY, `${ROOT}/Alpha`);
    const first = load();

    await userEvent.click(await screen.findByRole('button', { name: 'Back to projects' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    first.unmount();

    load();
    await screen.findByTestId('project-row');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
