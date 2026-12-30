import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveSettingsResult } from '@/common/types/features/app-context/app-context';
import type { Settings } from '@/common/types/storage/settings';
import { initI18n } from '@/i18n';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext, fakeUpdateSettings } from '@/features/app-context/test-support';
import { SettingsDialog } from './index';

const ROOT = '/projects';
const FAIL: SaveSettingsResult = { ok: false, error: new Error('disk') };
const FOLDER_ERROR = 'Could not save the new projects folder.';

// `jsdom` lacks these APIs, and Radix Select calls them.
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

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  initI18n('en');
});

afterEach(cleanup);

/** `picks`: successive answers of the folder picker (the last repeats); `results`: successive write results. */
function setup(picks: Array<string | null>, results: SaveSettingsResult[]) {
  const saved: Array<Partial<Settings>> = [];
  let picked = 0;

  function Host() {
    const [current, setCurrent] = useState<Settings>({ ...DEFAULT_SETTINGS });
    const value = fakeAppContext({
      settings: current,
      projectsRoot: current.projectsRoot ?? ROOT,
      platform: {
        kind: 'web',
        pickDirectory: async () => picks[Math.min(picked++, picks.length - 1)] ?? null,
        defaultProjectsRoot: ROOT,
      },
      updateSettings: fakeUpdateSettings({
        apply: (patch) => {
          saved.push(patch);
          setCurrent((previous) => ({ ...previous, ...patch }));
        },
        write: () => results[Math.min(saved.length, results.length) - 1],
      }),
    });

    return (
      <AppContextProvider value={value}>
        <SettingsDialog open onClose={vi.fn()} />
      </AppContextProvider>
    );
  }

  render(<Host />);

  return { saved };
}

function changeFolder() {
  return userEvent.click(screen.getByTestId('settings-change-folder'));
}

function error() {
  return screen.queryByTestId('settings-error');
}

describe('SettingsDialog: the error before a folder choice', () => {
  it('drops the folder error when the next folder choice is cancelled', async () => {
    const { saved } = setup(['/data/new', null], [FAIL]);

    await changeFolder();
    expect((await screen.findByTestId('settings-error')).textContent).toBe(FOLDER_ERROR);
    await changeFolder();
    await waitFor(() => expect(error()).toBeNull());
    expect(saved).toHaveLength(1);
  });

  it('drops a settings error when the same folder is chosen again', async () => {
    const { saved } = setup([ROOT], [FAIL]);

    await userEvent.click(screen.getByRole('switch', { name: 'Autosave' }));
    expect((await screen.findByTestId('settings-error')).textContent).toBe(
      'Could not save the settings.',
    );
    await changeFolder();
    await waitFor(() => expect(error()).toBeNull());
    expect(saved).toHaveLength(1);
  });

  it('still shows the folder error when the second folder write fails too', async () => {
    const { saved } = setup(['/a', '/b'], [FAIL]);

    await changeFolder();
    await screen.findByTestId('settings-error');
    await changeFolder();
    await waitFor(() => expect(saved).toHaveLength(2));
    expect((await screen.findByTestId('settings-error')).textContent).toBe(FOLDER_ERROR);
  });
});
