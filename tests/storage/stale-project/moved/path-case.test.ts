// @vitest-environment node
// Only the case of the path of X is corrected between the two reads, also on storage that does not tell case.
import { describe, expect, it, vi } from 'vitest';
import type { StorageEntry } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { WHEN } from '@/storage/testing/write-moments';
import {
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  makeWorld,
  markOf,
  ok,
} from '@tests/storage/stale-project/support';
import type { World } from '@tests/storage/stale-project/support';
import {
  removeWorldsAfterEach,
  createWorld,
  CONTRACTS_PATH_X,
  during,
  point,
  saveByWindow,
  renameByWindow,
  writeContractsByWindow,
  startOverByWindow,
} from './moves';

// The fake plugin puts the Tauri commands on window, which the node environment does not have
vi.hoisted(() => {
  const root = globalThis as { window?: unknown };

  root.window ??= globalThis;
});

vi.mock(
  '@tauri-apps/plugin-fs',
  async () => (await import('@/storage/adapters/tauri/fake-plugin-fs')).fsModule,
);
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

/** Memory that does not tell the case of names, as APFS and NTFS: a file keeps the name it was made with. */
class CaselessMemory extends MemoryStorage {
  private readonly made = new Map<string, string>();
  private at(path: string): string {
    const name = this.made.get(path.toLowerCase());

    if (name === undefined) {
      this.made.set(path.toLowerCase(), path);
    }

    return name ?? path;
  }
  override readText(path: string): Promise<string> {
    return super.readText(this.at(path));
  }
  override readBytes(path: string): Promise<Uint8Array> {
    return super.readBytes(this.at(path));
  }
  override writeText(path: string, content: string): Promise<void> {
    return super.writeText(this.at(path), content);
  }
  override writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    return super.writeBytes(this.at(path), bytes);
  }
  override exists(path: string): Promise<boolean> {
    return super.exists(this.at(path));
  }
  override list(dir: string): Promise<StorageEntry[]> {
    return super.list(this.at(dir));
  }
  override async remove(path: string): Promise<void> {
    await super.remove(this.at(path));
    this.made.delete(path.toLowerCase());
  }
}

removeWorldsAfterEach();

describe.each(['disk', 'memory', 'memory that does not tell case'] as const)(
  'only the case of the path of X was corrected, [%s]',
  (kind) => {
    it.each(
      [
        ['save', SCHEMA_X.file, saveByWindow] as const,
        ['rename', SCHEMA_X.file, renameByWindow] as const,
        ['contracts', CONTRACTS_PATH_X, writeContractsByWindow] as const,
        ['start over', CONTRACTS_PATH_X, startOverByWindow] as const,
      ].flatMap(([name, file, act]) => WHEN.map((when) => [name, when, { file, act }] as const)),
    )('%s, %s: the only file of X stays', async (name, when, { file, act }) => {
      let world: World;

      if (kind === 'memory that does not tell case') {
        const inner = new CaselessMemory();

        await inner.mkdir('/work');
        world = await makeWorld(inner, '/work', [SCHEMA_X, SCHEMA_Z]);
      } else {
        world = await createWorld(kind);
      }

      const one = await world.open();
      const isCaseless = await world.has('schemas/X.JSON');

      if (kind !== 'disk') {
        expect(isCaseless).toBe(kind !== 'memory');
      }

      const fired = during(one, { when, file }, async () => {
        // Where the disk tells the case, the other program renames the files
        if (!isCaseless) {
          await world.move(SCHEMA_X.file, 'schemas/X.json');
          await world.move(CONTRACTS_PATH_X, 'schemas/X.contracts.json');
        }

        await point(world, 'schemas/X.json');
      });

      ok((await act(one)) as never);
      expect(fired()).toBe(1);
      expect(await world.fileOf(SCHEMA_X.id)).toBe('schemas/X.json');
      expect(one.storage.log.filter((call) => call.op === 'remove')).toEqual([]);
      const schema = JSON.parse(await world.get('schemas/X.json'));
      const doc = JSON.parse(await world.get('schemas/X.contracts.json'));

      expect([schema.id, doc.schemaId]).toEqual([SCHEMA_X.id, SCHEMA_X.id]);

      if (name === 'save') {
        expect(markOf(schema)).toBe('edit');
      }

      if (name === 'rename') {
        expect(schema.name).toBe('New');
      }

      if (name === 'contracts') {
        expect(doc).toEqual(contractsOf(SCHEMA_X.id, '/edit'));
      }

      if (name === 'start over') {
        expect(doc.edges).toEqual({});
      }

      await world.healthy();
    });
  },
);
