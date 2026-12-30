import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type {
  AppContextValue,
  SaveSettingsResult,
} from '@/common/types/features/app-context/app-context';
import type { Settings } from '@/common/types/storage/settings';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import { AppContextProvider } from './index';
import { useChangeProjectsFolder } from './use-change-projects-folder';

const ROOT = '/projects';

function setup(pick: string | null, result: SaveSettingsResult = { ok: true }) {
  const updateSettings = vi.fn<(patch: Partial<Settings>) => Promise<SaveSettingsResult>>(
    async () => result,
  );
  const pickDirectory = vi.fn(async () => pick);
  const value: AppContextValue = {
    storage: new MemoryStorage(),
    settings: DEFAULT_SETTINGS,
    updateSettings,
    projectsRoot: ROOT,
    platform: { kind: 'web', pickDirectory, defaultProjectsRoot: ROOT },
    openSettings: () => {},
    settingsWarnings: [],
    setUnsavedWork: () => {},
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <AppContextProvider value={value}>{children}</AppContextProvider>
  );
  const hook = renderHook(() => useChangeProjectsFolder(), { wrapper });

  return { ...hook, updateSettings, pickDirectory };
}

describe('useChangeProjectsFolder', () => {
  it('saves the picked folder as projectsRoot', async () => {
    const { result, updateSettings } = setup('/other');
    let hasFailed = true;

    await act(async () => {
      hasFailed = await result.current.change();
    });

    expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ projectsRoot: '/other' });
    expect(hasFailed).toBe(false);
    expect(result.current.hasFailed).toBe(false);
  });

  it('does nothing when the picker is cancelled', async () => {
    const { result, updateSettings, pickDirectory } = setup(null);

    await act(async () => {
      expect(await result.current.change()).toBe(false);
    });

    expect(pickDirectory).toHaveBeenCalledOnce();
    expect(updateSettings).not.toHaveBeenCalled();
    expect(result.current.hasFailed).toBe(false);
  });

  it('does nothing when the same folder is picked', async () => {
    const { result, updateSettings } = setup(ROOT);

    await act(async () => {
      expect(await result.current.change()).toBe(false);
    });

    expect(updateSettings).not.toHaveBeenCalled();
    expect(result.current.hasFailed).toBe(false);
  });

  it('reports a failed write and raises the flag', async () => {
    const { result, updateSettings } = setup('/other', { ok: false, error: new Error('disk') });

    await act(async () => {
      expect(await result.current.change()).toBe(true);
    });

    expect(updateSettings).toHaveBeenCalledOnce();
    expect(result.current.hasFailed).toBe(true);
  });

  it('clears the flag when the next change starts', async () => {
    const { result, pickDirectory } = setup('/other', { ok: false, error: new Error('disk') });

    await act(async () => {
      await result.current.change();
    });

    expect(result.current.hasFailed).toBe(true);
    pickDirectory.mockResolvedValueOnce(null);

    await act(async () => {
      await result.current.change();
    });

    expect(result.current.hasFailed).toBe(false);
  });
});
