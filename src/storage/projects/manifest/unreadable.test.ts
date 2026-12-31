import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage, type StorageOp } from '@/storage/testing/scripted-storage';
import { FIRST_DAY, LATER_DAY, clockAt } from '@/storage/testing/clock';
import { createStoredDoc } from '@/storage/testing/contracts-docs';
import { saveContracts, setAsideContracts } from '@/storage/projects/contracts/contracts';
import {
  createProject,
  createSchema,
  deleteSchema,
  renameSchema,
  saveSchema,
} from '@/storage/projects/projects';
import { unmarkedBase } from '@/storage/testing/contracts-base';

// A write never replaces a `project.json` that cannot be read. saveSchema still writes its schema file when the
// manifest is corrupt or unreadable; every other operation writes nothing.

const ROOT = '/projects';
const DIR = '/projects/chat-app';
const MANIFEST = `${DIR}/project.json`;
const SCHEMAS = `${DIR}/schemas`;
const CONTRACTS_PATH = `${SCHEMAS}/orders.contracts.json`;

interface Fixture {
  storage: ScriptedStorage<MemoryStorage>;
  project: Project;
  schema: SchemaFile;
  good: string;
}

async function setup(): Promise<Fixture> {
  const storage = new ScriptedStorage(new MemoryStorage());
  const created = unwrap(
    await createProject(storage, { root: ROOT, name: 'Chat App' }, clockAt(FIRST_DAY)),
  );
  const { project, schema } = unwrap(
    await createSchema({ adapter: storage, project: created }, 'Orders', clockAt(FIRST_DAY)),
  );

  return { storage, project, schema, good: await storage.readText(MANIFEST) };
}

const MUTATIONS: StorageOp[] = ['writeText', 'writeBytes', 'mkdir', 'remove', 'removeEmptyDir'];

type Reason = 'corrupt' | 'newer_version' | 'io';

interface Breakage {
  name: string;
  reason: Reason;
  /** Puts the fixture into the state; `good` is the valid text. */
  apply: (storage: ScriptedStorage<MemoryStorage>, good: string) => Promise<void>;
}

function withEntries(good: string, entries: unknown[]): string {
  const raw = JSON.parse(good) as { schemas: unknown[] };

  return JSON.stringify({ ...raw, schemas: [...raw.schemas, ...entries] });
}

function text(make: (good: string) => string): Breakage['apply'] {
  return (storage, good) => storage.writeText(MANIFEST, make(good));
}

const BREAKAGES: Breakage[] = [
  { name: 'invalid_json', reason: 'corrupt', apply: text(() => '{not json') },
  { name: 'invalid_shape', reason: 'corrupt', apply: text(() => '{"hello":1}') },
  {
    name: 'reserved_id',
    reason: 'corrupt',
    apply: text((good) =>
      withEntries(good, [{ id: 'constructor', file: 'schemas/x.json', name: 'X' }]),
    ),
  },
  {
    name: 'duplicate_id',
    reason: 'corrupt',
    apply: text((good) =>
      withEntries(good, [
        { id: 'sch_dup', file: 'schemas/d1.json', name: 'D1' },
        { id: 'sch_dup', file: 'schemas/d2.json', name: 'D2' },
      ]),
    ),
  },
  {
    // No `schemas/d.json`: the entry to keep cannot be told
    name: 'duplicate_file with no owner',
    reason: 'corrupt',
    apply: text((good) =>
      withEntries(good, [
        { id: 'sch_d1', file: 'schemas/d.json', name: 'D1' },
        { id: 'sch_d2', file: 'schemas/d.json', name: 'D2' },
      ]),
    ),
  },
  {
    name: 'a newer format',
    reason: 'newer_version',
    apply: text(() => JSON.stringify({ formatVersion: 99, schemas: [] })),
  },
  {
    name: 'a read that fails',
    reason: 'io',
    apply: async (storage) => {
      storage.failOn('readText', { match: MANIFEST, times: Infinity });
    },
  },
];

async function bytesOf(storage: StorageAdapter, path: string): Promise<Uint8Array> {
  return storage.readBytes(path);
}

/** Every file under the project folder with its bytes, to compare a state with the state before. */
async function snapshot(storage: StorageAdapter): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await storage.list(dir)) {
      const path = storage.join(dir, entry.name);

      if (entry.kind === 'dir') {
        out[`${path}/`] = '';
        await walk(path);
      } else {
        out[path] = new TextDecoder().decode(await bytesOf(storage, path));
      }
    }
  };

  await walk(DIR);

  return out;
}

function refusal(result: ProjectResult<unknown> | { ok: false; error: unknown }) {
  if (result.ok) {
    throw new Error('expected a refusal');
  }

  return result.error;
}

describe.each(BREAKAGES)('project.json is unreadable: $name', ({ reason, apply }) => {
  const refused = { code: 'manifest_unreadable', reason, path: MANIFEST };

  it('saveSchema: the schema file is written (newer_version: nothing), project.json is not', async () => {
    const { storage, project, schema, good } = await setup();

    await apply(storage, good);
    const before = await snapshot(storage);
    const changed = { ...schema, kind: 'changed' };

    const result = await saveSchema({ adapter: storage, project }, changed, clockAt(LATER_DAY));

    const error = refusal(result);

    if (reason === 'newer_version') {
      expect(error).toEqual(refused);
      expect(await snapshot(storage)).toEqual(before);
    } else {
      expect(error).toEqual({ ...refused, isSchemaWritten: true });
      expect(await storage.readText(`${DIR}/${project.manifest.schemas[0]!.file}`)).toBe(
        serializeSchema(changed),
      );
      expect(await snapshot(storage)).toEqual({
        ...before,
        [`${DIR}/${project.manifest.schemas[0]!.file}`]: serializeSchema(changed),
      });
    }
  });

  it('createSchema: not a byte is written, no orphan schema file', async () => {
    const { storage, project, good } = await setup();

    await apply(storage, good);
    const before = await snapshot(storage);

    const result = await createSchema({ adapter: storage, project }, 'Billing', clockAt(LATER_DAY));

    expect(refusal(result)).toEqual(refused);
    expect(await snapshot(storage)).toEqual(before);
  });

  it('renameSchema: not a single write call, the schema file is not written and put back', async () => {
    const { storage, project, schema, good } = await setup();

    await apply(storage, good);
    const before = await snapshot(storage);
    const start = storage.log.length;

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schema.id, name: 'Orders v2' },
      clockAt(LATER_DAY),
    );

    expect(refusal(result)).toEqual(refused);
    expect(storage.log.slice(start).filter(({ op }) => MUTATIONS.includes(op))).toEqual([]);
    expect(await snapshot(storage)).toEqual(before);
  });

  it('deleteSchema: no file is removed, project.json is not touched', async () => {
    const { storage, project, schema, good } = await setup();

    await apply(storage, good);
    const before = await snapshot(storage);

    const result = await deleteSchema({ adapter: storage, project }, schema.id, clockAt(LATER_DAY));

    expect(refusal(result)).toEqual(refused);
    expect(await snapshot(storage)).toEqual(before);
  });

  it.each([
    ['ours', unmarkedBase(createStoredDoc('sch_any'))],
    ['absent', { kind: 'absent' }],
  ] as const)('saveContracts (base %s): nothing written, no copy', async (_, base) => {
    const { storage, project, schema, good } = await setup();

    // A contracts file is on disk: with a base other than `ours` it would be copied aside before the write
    await storage.writeText(CONTRACTS_PATH, serializeContracts(createStoredDoc(schema.id)));
    await apply(storage, good);
    const before = await snapshot(storage);
    const first = createStoredDoc(schema.id);
    const next = {
      ...first,
      edges: { ...first.edges, e_2: [{ id: 'c_2', form: 'http', method: 'POST', path: '/b' }] },
    } as ContractsFile;

    const result = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: next, base },
      clockAt(LATER_DAY),
    );

    expect(result).toEqual({ ok: false, error: refused, isWritten: false, aside: null });
    expect(await snapshot(storage)).toEqual(before);
    expect(
      (await storage.list(SCHEMAS))
        .map((entry) => entry.name)
        .filter((name) => name.endsWith('.bak.json')),
    ).toEqual([]);
  });

  it('setAsideContracts: no copy, the contracts file keeps its bytes', async () => {
    const { storage, project, schema, good } = await setup();

    await storage.writeText(CONTRACTS_PATH, serializeContracts(createStoredDoc(schema.id)));
    await apply(storage, good);
    const before = await snapshot(storage);

    const result = await setAsideContracts(
      { adapter: storage, project },
      schema.id,
      clockAt(LATER_DAY),
    );

    expect(result).toEqual({ ok: false, error: refused, isWritten: false, aside: null });
    expect(await snapshot(storage)).toEqual(before);
  });

  it('after the file is repaired the next operation passes, without reopening the project', async () => {
    const { storage, project, schema, good } = await setup();

    await apply(storage, good);
    expect(
      (
        await renameSchema(
          { adapter: storage, project },
          { schemaId: schema.id, name: 'Orders v2' },
          clockAt(LATER_DAY),
        )
      ).ok,
    ).toBe(false);

    storage.clearFailures();
    await storage.writeText(MANIFEST, good);

    const renamed = unwrap(
      await renameSchema(
        { adapter: storage, project },
        { schemaId: schema.id, name: 'Orders v2' },
        clockAt(LATER_DAY),
      ),
    );

    expect(renamed.manifest.schemas[0]!.name).toBe('Orders v2');
    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project: renamed },
        { ...schema, kind: 'changed' },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.manifest.schemas[0]!.updatedAt).toBe(LATER_DAY);
  });
});

describe('a project.json that can be read or is not there is still written', () => {
  it('a readable manifest with an entry another writer added is merged into the write', async () => {
    const { storage, project, schema, good } = await setup();
    const other = { id: 'sch_other', file: 'schemas/other.json', name: 'Other' };

    await storage.writeText(MANIFEST, withEntries(good, [other]));

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schema, kind: 'changed' },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.manifest.schemas.map((entry) => entry.id)).toEqual([schema.id, 'sch_other']);
    expect(JSON.parse(await storage.readText(MANIFEST)).schemas).toHaveLength(2);
  });

  it('a missing manifest is written by saveSchema', async () => {
    const { storage, project, schema } = await setup();

    await storage.remove(MANIFEST);

    const saved = unwrap(
      await saveSchema(
        { adapter: storage, project },
        { ...schema, kind: 'changed' },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.manifest.schemas.map((entry) => entry.id)).toEqual([schema.id]);
    expect(JSON.parse(await storage.readText(MANIFEST)).schemas).toHaveLength(1);
  });

  it('createProject in a new folder is written', async () => {
    const storage = new ScriptedStorage(new MemoryStorage());
    const created = unwrap(
      await createProject(storage, { root: ROOT, name: 'Fresh' }, clockAt(FIRST_DAY)),
    );

    expect(JSON.parse(await storage.readText(`${created.dir}/project.json`)).name).toBe('Fresh');
  });

  it('createSchema is still refused for a missing manifest (not_found), as before', async () => {
    const { storage, project } = await setup();

    await storage.remove(MANIFEST);

    expect(
      refusal(await createSchema({ adapter: storage, project }, 'Billing', clockAt(LATER_DAY))),
    ).toEqual({
      code: 'not_found',
      path: MANIFEST,
    });
  });
});

describe('the stamp after the contracts file (the manifest breaks between the check and the stamp)', () => {
  it('the contracts file is written, the stamp is refused: written is still true', async () => {
    const { storage, project, schema } = await setup();
    const inner = storage.inner;
    const read = storage.readText.bind(storage);
    let manifestReads = 0;

    storage.readText = async (path: string) => {
      // 1st read: the check before the contracts; 2nd: the stamp after them
      if (path === MANIFEST && ++manifestReads === 2) {
        await inner.writeText(MANIFEST, '{bad');
      }

      return read(path);
    };

    const doc = createStoredDoc(schema.id);

    const result = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc, base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(result).toEqual({
      ok: false,
      error: { code: 'manifest_unreadable', reason: 'corrupt', path: MANIFEST },
      isWritten: true,
      aside: null,
      base: {
        kind: 'ours',
        file: 'schemas/orders.contracts.json',
        mark: await inner.fileMark(CONTRACTS_PATH),
        doc,
      },
    });
    expect(await storage.readText(CONTRACTS_PATH)).toBe(serializeContracts(doc));
    expect(await storage.readText(MANIFEST)).toBe('{bad');
  });
});

describe('renameSchema and the check before its first write', () => {
  it('the manifest breaks between the check and the write: the schema file goes back byte for byte', async () => {
    const { storage, project, schema } = await setup();
    const path = `${DIR}/${project.manifest.schemas[0]!.file}`;
    const before = await storage.readText(path);
    const read = storage.readText.bind(storage);
    let manifestReads = 0;

    storage.readText = async (filePath: string) => {
      // 1st read: the check before the schema file; 2nd: the write of project.json
      if (filePath === MANIFEST && ++manifestReads === 2) {
        await storage.inner.writeText(MANIFEST, '{bad');
      }

      return read(filePath);
    };

    const start = storage.log.length;

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schema.id, name: 'Orders v2' },
      clockAt(LATER_DAY),
    );

    expect(refusal(result)).toEqual({
      code: 'manifest_unreadable',
      reason: 'corrupt',
      path: MANIFEST,
    });
    // The new text, then the old one back; project.json is never written
    expect(storage.log.slice(start).filter(({ op }) => MUTATIONS.includes(op))).toEqual([
      { op: 'writeText', path },
      { op: 'writeBytes', path },
    ]);
    expect(await storage.readText(path)).toBe(before);
    expect(await storage.readText(MANIFEST)).toBe('{bad');
  });

  it('a broken schema file is reported as its own error, even when project.json is broken too', async () => {
    const { storage, project, schema } = await setup();
    const path = `${DIR}/${project.manifest.schemas[0]!.file}`;

    await storage.writeText(path, '{ broken');
    await storage.writeText(MANIFEST, '{bad');

    const result = await renameSchema(
      { adapter: storage, project },
      { schemaId: schema.id, name: 'Orders v2' },
      clockAt(LATER_DAY),
    );

    expect(refusal(result)).toMatchObject({ code: 'corrupt', path });
  });
});

describe('two entries of one file, the one to keep inside it', () => {
  it('is not unreadable: the write passes and leaves one entry of the file', async () => {
    const { storage, project, good } = await setup();
    const file = project.manifest.schemas[0]!.file;

    await storage.writeText(MANIFEST, withEntries(good, [{ id: 'sch_d2', file, name: 'D2' }]));

    const created = unwrap(
      await createSchema({ adapter: storage, project }, 'Billing', clockAt(LATER_DAY)),
    );

    expect(created.project.manifest.schemas.map((entry) => entry.name)).toEqual([
      'Orders',
      'Billing',
    ]);
    expect(await storage.readText(MANIFEST)).not.toContain('sch_d2');
  });
});

describe('another schema inside the file and a project.json that cannot be read', () => {
  it.each(BREAKAGES.filter((breakage) => breakage.reason !== 'newer_version'))(
    '$name: the save is refused without schemaWritten, nothing changes',
    async ({ reason, apply }) => {
      const { storage, project, schema, good } = await setup();
      const path = `${DIR}/${project.manifest.schemas[0]!.file}`;

      await storage.writeText(path, serializeSchema({ ...schema, id: 'sch_other' }));
      await apply(storage, good);
      storage.log.length = 0;

      const result = await saveSchema({ adapter: storage, project }, schema, clockAt(LATER_DAY));

      expect(result).toMatchObject({ ok: false, error: { code: 'manifest_unreadable', reason } });
      expect((result as { error: object }).error).not.toHaveProperty('isSchemaWritten');
      expect(storage.log.filter((call) => MUTATIONS.includes(call.op))).toEqual([]);
    },
  );
});
