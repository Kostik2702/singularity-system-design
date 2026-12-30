// What the built page of e2e cannot do: a screen that throws, StrictMode, a failed start,
// a storage that refuses as a whole.
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePlatform } from '@/features/app-context/test-support';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { createProject } from '@/storage/projects';
import { App } from './App';

const broken = vi.hoisted(() => ({ editor: false }));

vi.mock('@/features/editor', async (original) => {
  const real = await original<typeof import('@/features/editor')>();

  return {
    ...real,
    EditorScreen: (props: Parameters<typeof real.EditorScreen>[0]) => {
      if (broken.editor) {
        throw new Error('the screen broke');
      }

      return <real.EditorScreen {...props} />;
    },
  };
});

const KEY = 'ssd.open-project.v1';
const TITLE = 'The app started over';
const ROOT = '/docs/singularity-system-design';

function stored() {
  return window.sessionStorage.getItem(KEY);
}

function message() {
  return screen.queryByRole('dialog', { name: TITLE });
}

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  window.sessionStorage.clear();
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
});

afterEach(() => {
  cleanup();
  broken.editor = false;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function app() {
  const storage = new MemoryStorage();
  const created = await createProject(storage, { root: ROOT, name: 'Alpha' });

  if (!created.ok) {
    throw new Error('seed failed');
  }

  const platform = makePlatform(storage);

  return (load = async () => platform) =>
    render(
      <StrictMode>
        <App platform={load} />
      </StrictMode>,
    );
}

async function open() {
  return userEvent.click(await screen.findByTestId('project-row'));
}

describe('page restart: the record of the open project', () => {
  it('leaving from the error screen of the project erases the record', async () => {
    const load = await app();

    vi.spyOn(console, 'error').mockImplementation(() => {});
    broken.editor = true;
    const first = load();

    await open();
    await screen.findByRole('alert');
    expect(stored(), 'until the list is shown the project is open').not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Back to projects' }));
    await screen.findByTestId('project-row');
    expect(stored()).toBeNull();
    first.unmount();
    load();
    await screen.findByTestId('project-row');
    expect(message()).toBeNull();
  });

  it('a start that failed keeps the record; after "Retry" the message is shown once', async () => {
    const load = await app();
    const platform = makePlatform(new MemoryStorage());

    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.sessionStorage.setItem(KEY, `${ROOT}/Alpha`);
    let shouldFail = true;

    load(async () => {
      if (shouldFail) {
        throw new Error('no settings');
      }

      return platform;
    });

    await screen.findByRole('alert');
    expect(stored()).toBe(`${ROOT}/Alpha`);
    expect(message()).toBeNull();
    shouldFail = false;
    await userEvent.click(screen.getByRole('button'));
    expect(await screen.findByRole('dialog', { name: TITLE })).toBeTruthy();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(stored()).toBeNull();
  });

  it('a storage that refuses as a whole: the project opens, no message, no error', async () => {
    const load = await app();
    const errors = vi.spyOn(console, 'error');
    const refused = vi.fn(() => {
      throw new DOMException('refused', 'SecurityError');
    });

    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(refused);
    load();
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Back to projects' }));
    await screen.findByTestId('project-row');
    expect(message()).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(refused).toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });
});
