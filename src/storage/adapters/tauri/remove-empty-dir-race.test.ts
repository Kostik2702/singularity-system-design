// The window between the checks of the adapter and the `remove_entry` command (SSD-412, from the acceptance of
// SSD-411): the command is what decides, so what the adapter saw a moment ago must not cost a file.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { codeOf } from '@/storage/testing/results';
import { fake, fsModule, ipc } from './fake-plugin-fs';
import { createTauriStorage } from './tauri-storage';

vi.mock('@tauri-apps/plugin-fs', async () => (await import('./fake-plugin-fs')).fsModule);

describe('tauri(fake): removeEmptyDir between the check and the command', () => {
  const storage = createTauriStorage();

  beforeEach(() => fake.reset());

  /** The next `remove_entry` call first runs `meanwhile`, then goes on to the fake command as it is. */
  function beforeCommand(meanwhile: () => Promise<void>): void {
    const real = ipc.invoke.getMockImplementation();

    expect(real).toBeDefined();
    ipc.invoke.mockImplementationOnce(async (...args: Parameters<NonNullable<typeof real>>) => {
      await meanwhile();

      return real!(...args);
    });
  }

  it('a file written into the folder after the check: not_empty from the command itself, the file stays', async () => {
    await storage.mkdir('/work/d');
    beforeCommand(() => storage.writeText('/work/d/late.txt', 'late'));
    expect(await codeOf(storage.removeEmptyDir('/work/d'))).toBe('not_empty');
    expect(await storage.readText('/work/d/late.txt')).toBe('late');
  });

  it('the folder replaced by a file after the check: refused (io), the file stays', async () => {
    await storage.mkdir('/work/d');
    beforeCommand(async () => {
      await storage.remove('/work/d');
      await storage.writeText('/work/d', 'file now');
    });
    expect(await codeOf(storage.removeEmptyDir('/work/d'))).toBe('io');
    expect(await storage.readText('/work/d')).toBe('file now');
  });

  it('exists failing after stat said dir: io, nothing is removed', async () => {
    await storage.mkdir('/work/d');
    fsModule.exists.mockRejectedValueOnce(new Error('boom'));
    expect(await codeOf(storage.removeEmptyDir('/work/d'))).toBe('io');
    expect(fake.names('/work')).toEqual(['d']);
  });
});
