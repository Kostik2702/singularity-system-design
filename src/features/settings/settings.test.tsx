import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveSettingsResult } from '@/common/types/features/app-context/app-context';
import type { Settings } from '@/common/types/storage/settings';
import { initI18n, setLanguage } from '@/i18n';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext, fakeUpdateSettings } from '@/features/app-context/test-support';
import { SettingsDialog } from './index';

const ROOT = '/projects';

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

interface Options {
  settings?: Partial<Settings>;
  pick?: string | null;
  /** Results of the successive writes; the last one repeats. */
  saveResults?: SaveSettingsResult[];
}

function setup({ settings = {}, pick = null, saveResults = [{ ok: true }] }: Options = {}) {
  const saved: Array<Partial<Settings>> = [];
  const onClose = vi.fn();

  function Host() {
    const [current, setCurrent] = useState<Settings>({ ...DEFAULT_SETTINGS, ...settings });
    const value = fakeAppContext({
      settings: current,
      projectsRoot: current.projectsRoot ?? ROOT,
      platform: { kind: 'web', pickDirectory: async () => pick, defaultProjectsRoot: ROOT },
      // Like the real context: the value is applied first, a failed write does not roll it back.
      updateSettings: fakeUpdateSettings({
        apply: async (patch) => {
          saved.push(patch);
          setCurrent((previous) => ({ ...previous, ...patch }));

          if (patch.language) {
            await setLanguage(patch.language);
          }
        },
        write: () => saveResults[Math.min(saved.length, saveResults.length) - 1],
      }),
    });

    return (
      <AppContextProvider value={value}>
        <SettingsDialog open onClose={onClose} />
      </AppContextProvider>
    );
  }

  render(<Host />);

  return { saved, onClose };
}

describe('SettingsDialog', () => {
  it('shows the title, four rows in the mockup order, the hint, the folder and a single Done button', () => {
    setup({ settings: { language: 'en', projectsRoot: '/data/p' } });
    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    const text = dialog.textContent ?? '';
    const order = ['Language', 'Theme', 'Autosave', 'Projects folder'].map((label) =>
      text.indexOf(label),
    );

    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((left, right) => left - right)).toEqual(order);
    expect(text).toContain(
      'Changes are written to disk right after each edit. If turned off, save with the “Save” button or the Ctrl+S shortcut (⌘S on Mac).',
    );
    expect(screen.getByTestId('settings-projects-folder').textContent).toBe('/data/p');
    expect(screen.getByRole('button', { name: 'Change folder' })).toBeTruthy();
    const buttons = within(dialog)
      .getAllByRole('button')
      .map((element) => element.textContent);

    expect(buttons.filter((button) => button === 'Done')).toEqual(['Done']);
    expect(buttons).not.toContain('Cancel');
    expect(buttons).not.toContain('Apply');
  });

  it('shows the effective interface language when the setting is "system language"', () => {
    initI18n('uk');
    setup({ settings: { language: null } });
    expect(screen.getByTestId('settings-language').textContent).toBe('Українська');
  });

  it.each([
    ['English', 'en'],
    ['Русский', 'ru'],
    ['Українська', 'uk'],
  ])('choosing "%s" saves language %s', async (name, code) => {
    // Start from a different language so the choice is always a change.
    const { saved } = setup({ settings: { language: code === 'en' ? 'ru' : 'en' } });

    await userEvent.click(screen.getByTestId('settings-language'));
    await userEvent.click(await screen.findByRole('option', { name }));
    expect(saved).toEqual([{ language: code }]);
  });

  it('relabels the window at once when the language changes, with no reload', async () => {
    setup({ settings: { language: 'en' } });
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
    await userEvent.click(screen.getByTestId('settings-language'));
    await userEvent.click(await screen.findByRole('option', { name: 'Русский' }));
    const dialog = await screen.findByRole('dialog', { name: 'Настройки' });

    expect(within(dialog).getByText('Тема')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Изменить папку' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Готово' })).toBeTruthy();
    expect(within(dialog).getByTestId('settings-language').textContent).toBe('Русский');
  });

  it.each([
    ['Dark', 'dark', 'light'],
    ['Light', 'light', 'dark'],
    ['Match system', 'system', 'dark'],
  ])('choosing the theme "%s" saves theme %s', async (label, theme, start) => {
    const { saved } = setup({ settings: { theme: start as Settings['theme'] } });

    await userEvent.click(
      within(screen.getByTestId('settings-theme')).getByRole('radio', { name: label }),
    );
    expect(saved).toEqual([{ theme }]);
  });

  it('marks the current theme as selected', () => {
    setup({ settings: { theme: 'light' } });
    const group = screen.getByTestId('settings-theme');

    expect(within(group).getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(within(group).getByRole('radio', { name: 'Dark' }).getAttribute('aria-checked')).toBe(
      'false',
    );
  });

  it.each([
    [false, true],
    [true, false],
  ])('toggling autosave from %s saves autosave %s', async (isStartOn, isNextOn) => {
    const { saved } = setup({ settings: { autosave: isStartOn } });
    const toggle = screen.getByRole('switch', { name: 'Autosave' });

    expect(toggle.getAttribute('aria-checked')).toBe(String(isStartOn));
    await userEvent.click(toggle);
    expect(saved).toEqual([{ autosave: isNextOn }]);
    expect(toggle.getAttribute('aria-checked')).toBe(String(isNextOn));
  });

  it('saves the chosen folder and shows it', async () => {
    const { saved } = setup({ pick: '/data/new' });

    await userEvent.click(screen.getByTestId('settings-change-folder'));
    expect(await screen.findByText('/data/new')).toBeTruthy();
    expect(saved).toEqual([{ projectsRoot: '/data/new' }]);
    expect(screen.queryByTestId('settings-error')).toBeNull();
  });

  it('saves nothing when the folder choice is cancelled', async () => {
    const { saved } = setup({ pick: null });

    await userEvent.click(screen.getByTestId('settings-change-folder'));
    expect(saved).toEqual([]);
    expect(screen.getByTestId('settings-projects-folder').textContent).toBe(ROOT);
    expect(screen.queryByTestId('settings-error')).toBeNull();
  });

  it('saves nothing when the same folder is chosen again', async () => {
    const { saved } = setup({ pick: ROOT });

    await userEvent.click(screen.getByTestId('settings-change-folder'));
    expect(saved).toEqual([]);
  });

  it('shows the folder error when the folder cannot be saved', async () => {
    setup({ pick: '/data/new', saveResults: [{ ok: false, error: new Error('disk') }] });
    await userEvent.click(screen.getByTestId('settings-change-folder'));
    const alert = await screen.findByTestId('settings-error');

    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toBe('Could not save the new projects folder.');
  });

  it('shows an error when a setting cannot be saved, and keeps the applied value', async () => {
    setup({
      settings: { autosave: false },
      saveResults: [{ ok: false, error: new Error('disk') }],
    });
    const toggle = screen.getByRole('switch', { name: 'Autosave' });

    await userEvent.click(toggle);
    expect((await screen.findByTestId('settings-error')).textContent).toBe(
      'Could not save the settings.',
    );
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('clears the error after the next successful change', async () => {
    setup({
      settings: { autosave: false },
      saveResults: [{ ok: false, error: new Error('disk') }, { ok: true }],
    });
    const toggle = screen.getByRole('switch', { name: 'Autosave' });

    await userEvent.click(toggle);
    await screen.findByTestId('settings-error');
    await userEvent.click(toggle);
    expect(screen.queryByTestId('settings-error')).toBeNull();
  });

  it('closes with Done and writes nothing', async () => {
    const { onClose, saved } = setup();

    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(saved).toEqual([]);
  });

  it('closes with Escape and writes nothing, also after a cancelled folder choice', async () => {
    const { onClose, saved } = setup({ pick: null });

    await userEvent.click(screen.getByTestId('settings-change-folder'));
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(saved).toEqual([]);
    expect(screen.getByTestId('settings-projects-folder').textContent).toBe(ROOT);
  });
});
