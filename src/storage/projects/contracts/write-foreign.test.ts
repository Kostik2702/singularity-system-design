import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { unwrap } from '@/storage/testing/results';
import { createProject, createSchema } from '@/storage/projects/projects';
import { unmarkedBase } from '@/storage/testing/contracts-base';
import { saveContracts } from './contracts';

const DIR = '/p/chat';
const MANIFEST = `${DIR}/project.json`;

/** Runs `before` ahead of a given reading of `project.json`, and logs every file read. */
class Meddled extends MemoryStorage {
  before = new Map<number, () => Promise<void>>();
  read: string[] = [];
  private manifestReads = 0;
  private isMeddling = false;

  override async readText(path: string) {
    await this.meddle(path);

    return super.readText(path);
  }

  override async readBytes(path: string) {
    await this.meddle(path);

    return super.readBytes(path);
  }

  private async meddle(path: string) {
    if (this.isMeddling) {
      return;
    }

    this.read.push(path);

    if (path !== MANIFEST) {
      return;
    }

    this.manifestReads += 1;
    // What the other window reads while it works is not counted
    this.isMeddling = true;
    await this.before.get(this.manifestReads)?.();
    this.isMeddling = false;
  }

  countFromNow() {
    this.manifestReads = 0;
    this.read = [];
  }
}

async function moveFile(storage: MemoryStorage, from: string, to: string) {
  await storage.writeText(to, await storage.readText(from));
  await storage.remove(from);
}

async function editJson(
  storage: MemoryStorage,
  edit: (manifest: { id: string; schemas: { file: string }[] }) => void,
) {
  const manifest = JSON.parse(new TextDecoder().decode(await storage.readBytes(MANIFEST)));

  edit(manifest);
  await storage.writeText(MANIFEST, JSON.stringify(manifest));
}

/** Another window renames the files of the schema, then another project takes the folder. */
async function savedIntoSwappedFolder() {
  const storage = new Meddled();
  const made = unwrap(
    await createSchema(
      {
        adapter: storage,
        project: unwrap(await createProject(storage, { root: '/p', name: 'Chat' })),
      },
      'Orders',
    ),
  );
  const id = made.schema.id;
  const doc: ContractsFile = { formatVersion: 1, schemaId: id, edges: {} };
  const first = unwrap(
    await saveContracts(
      { adapter: storage, project: made.project },
      { schemaId: id, doc, base: { kind: 'absent' } },
    ),
  );
  const written = `${DIR}/schemas/orders.contracts.json`;

  // The first reading finds the place, the second stamps the entry, the third starts the repeat
  storage.before.set(2, async () => {
    await moveFile(storage, written, `${DIR}/schemas/moved.contracts.json`);
    await moveFile(storage, `${DIR}/schemas/orders.json`, `${DIR}/schemas/moved.json`);

    await editJson(storage, (manifest) => {
      manifest.schemas = manifest.schemas.map((entry) => ({
        ...entry,
        file: 'schemas/moved.json',
      }));
    });
  });

  storage.before.set(3, () =>
    editJson(storage, (manifest) => {
      manifest.id = 'prj_other';
    }),
  );

  storage.countFromNow();

  return {
    storage,
    result: await saveContracts(
      { adapter: storage, project: first.project },
      { schemaId: id, doc, base: unmarkedBase(doc) },
    ),
  };
}

describe('saveContracts: another project takes the folder before the repeat', () => {
  it('is refused as not written, and no file of the other project is read', async () => {
    const { storage, result } = await savedIntoSwappedFolder();

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'project_mismatch' },
      isWritten: false,
    });
    expect(storage.read.at(-1)).toBe(MANIFEST);
  });
});
