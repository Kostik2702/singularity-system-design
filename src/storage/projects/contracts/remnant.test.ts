import { describe, expect, it } from 'vitest';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { LATER_DAY, clockAt } from '@/storage/testing/clock';
import { openProject } from '@/storage/projects/projects';
import { loadContracts, saveContracts } from './contracts';
import { DIR, SCHEMAS, STAMP, setup, docOf, textOf, put, names, withSchemas } from './testing/room';

describe('the first write over a remnant asks again whose it is', () => {
  const MANIFEST = `${DIR}/project.json`;
  const COPY = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;
  const GONE = { id: 'sch_gone', file: 'schemas/gone-2.json', name: 'Gone' };
  const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

  /** `setup` with the remnant `bytes` under the contracts name of "Orders", read as such; the log starts after that. */
  async function withRemnant(bytes = utf8(textOf(docOf(GONE.id)))) {
    const fixture = await setup();
    const { storage, project, schema, contractsPath } = fixture;

    await storage.writeBytes(contractsPath, bytes);
    const base = unwrap(await loadContracts({ adapter: storage, project }, schema.id));

    if (base.kind !== 'leftover') {
      throw new Error(`expected a leftover, got ${base.kind}`);
    }

    storage.log.length = 0;
    const save = (
      options: Parameters<typeof saveContracts>[2] = clockAt(LATER_DAY),
      known = project,
    ) =>
      saveContracts(
        { adapter: storage, project: known },
        { schemaId: schema.id, doc: docOf(schema.id), base },
        options,
      );

    return { ...fixture, bytes, save };
  }

  /** Rewrites the entries of `project.json` past the log, as `git pull` does; the project in memory does not know. */
  async function editManifest(
    storage: ScriptedStorage<MemoryStorage>,
    edit: (schemas: unknown[]) => unknown[],
  ): Promise<void> {
    const manifest = JSON.parse(await storage.inner.readText(MANIFEST)) as { schemas: unknown[] };

    manifest.schemas = edit(manifest.schemas);
    await storage.inner.writeText(MANIFEST, JSON.stringify(manifest));
  }

  const copies = async (storage: ScriptedStorage<MemoryStorage>): Promise<string[]> =>
    (await names(storage.inner)).filter((name) => name.endsWith('.bak.json'));

  async function snapshot(storage: ScriptedStorage<MemoryStorage>) {
    const files = [MANIFEST, ...(await names(storage.inner)).map((name) => `${SCHEMAS}/${name}`)];

    return Promise.all(
      files.map(async (path) => [path, [...(await storage.inner.readBytes(path))]] as const),
    );
  }

  it.each(['first', 'last'])(
    'the owner is back in project.json (%s entry): its contracts go to a copy, then ours are written',
    async (place) => {
      const { storage, schema, contractsPath, bytes, save } = await withRemnant();

      await editManifest(storage, (all) => (place === 'first' ? [GONE, ...all] : [...all, GONE]));
      const saved = unwrap(await save());

      expect(saved.aside).toBe(COPY);
      expect(await copies(storage)).toHaveLength(1);
      expect(await storage.readBytes(COPY)).toEqual(bytes);
      expect(await storage.readText(contractsPath)).toBe(textOf(docOf(schema.id)));
      const ids = unwrap(await openProject(storage, DIR)).manifest.schemas.map((entry) => entry.id);

      expect([...ids].sort()).toEqual([schema.id, GONE.id].sort());
    },
  );

  it('the owner is back in the project in memory only: copied too', async () => {
    const { storage, project, bytes, save } = await withRemnant();
    const known = withSchemas(project, [...project.manifest.schemas, GONE]);

    expect(unwrap(await save(clockAt(LATER_DAY), known)).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
  });

  it.each([
    ['nothing', []],
    ['an unrelated schema', [{ ...GONE, id: 'sch_c' }]],
    ['an id in another case', [{ ...GONE, id: 'SCH_GONE' }]],
    ['an id with a trailing space', [{ ...GONE, id: 'sch_gone ' }]],
  ])('the owner is not back, %s was added: copied all the same', async (_, added) => {
    const { storage, schema, contractsPath, bytes, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, ...added]);
    expect(unwrap(await save()).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
    expect(await copies(storage)).toHaveLength(1);
    expect(await storage.readText(contractsPath)).toBe(textOf(docOf(schema.id)));
  });

  it('the owner is back: one listing of the folder and one write of the copy more, nothing else', async () => {
    const { storage, contractsPath, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, GONE]);
    unwrap(await save());
    expect(storage.log).toEqual([
      { op: 'readText', path: MANIFEST },
      { op: 'readBytes', path: `${SCHEMAS}/orders.json` },
      { op: 'fileMark', path: contractsPath },
      { op: 'readBytes', path: contractsPath },
      { op: 'list', path: SCHEMAS },
      { op: 'writeBytes', path: COPY },
      { op: 'fileMark', path: contractsPath },
      { op: 'writeText', path: contractsPath },
      { op: 'fileMark', path: contractsPath },
      { op: 'readText', path: MANIFEST },
      { op: 'writeText', path: MANIFEST },
    ]);
  });

  it('project.json is gone: the owner cannot be checked, the remnant is copied', async () => {
    const { storage, schema, contractsPath, bytes, save } = await withRemnant();

    await storage.inner.remove(MANIFEST);
    expect(unwrap(await save()).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
    expect(await storage.readText(contractsPath)).toBe(textOf(docOf(schema.id)));
  });

  it.each([
    ['bytes that are not UTF-8', [0xff]],
    ['the character U+FFFD itself', [0xef, 0xbf, 0xbd]],
  ])('the schemaId of the remnant holds %s: the owner is unknown, copied', async (_, bad) => {
    const [head, tail] = textOf(docOf('sch_?')).split('?') as [string, string];
    const { storage, bytes, save } = await withRemnant(
      new Uint8Array([...utf8(head), ...bad, ...utf8(tail)]),
    );

    expect(unwrap(await save()).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
  });

  it.each([
    ['the write of the copy', 'writeBytes'],
    ['the listing for its name', 'list'],
  ] as const)('the owner is back and %s fails: io, every file as it was', async (_, op) => {
    const { storage, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, GONE]);
    const before = await snapshot(storage);

    storage.failOn(op);
    expect(await save()).toMatchObject({
      ok: false,
      error: { code: 'io' },
      isWritten: false,
      aside: null,
    });
    expect(await snapshot(storage)).toEqual(before);
  });

  it.each([
    ['is still there: the copy is reused and told', false, COPY],
    ['is gone again: the same copy all the same', true, COPY],
  ])('the repeat after a failed file, the owner %s', async (_, isGoneAgain, aside) => {
    const { storage, schema, contractsPath, bytes, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, GONE]);
    storage.failOn('writeText', { match: contractsPath });
    expect(await save()).toMatchObject({ ok: false, isWritten: false, aside: COPY });
    expect(await storage.readBytes(contractsPath)).toEqual(bytes);

    if (isGoneAgain) {
      await editManifest(storage, (all) => all.slice(0, -1));
    }

    const later = { ...clockAt('2026-12-18T10:20:45.000Z'), reuseAside: COPY };

    expect(unwrap(await save(later)).aside).toBe(aside);
    expect(await copies(storage)).toHaveLength(1);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
    expect(await storage.readText(contractsPath)).toBe(textOf(docOf(schema.id)));
  });

  it('the owner is back with its old file, only its entry in project.json: refused before the copy', async () => {
    const { storage, save } = await withRemnant();

    await editManifest(storage, () => [{ ...GONE, file: 'schemas/orders.json' }]);
    const before = await snapshot(storage);

    expect(await save()).toMatchObject({
      ok: false,
      error: { code: 'contracts_path_conflict' },
      isWritten: false,
      aside: null,
    });
    expect(await snapshot(storage)).toEqual(before);
  });

  it('the owner is back with its old file, both entries: left out, its contracts copied', async () => {
    const { storage, schema, contractsPath, bytes, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, { ...GONE, file: 'schemas/orders.json' }]);
    expect(unwrap(await save()).aside).toBe(COPY);
    expect(await storage.readBytes(COPY)).toEqual(bytes);
    expect(await storage.readText(contractsPath)).toBe(textOf(docOf(schema.id)));
    expect(await storage.readText(MANIFEST)).not.toContain(GONE.id);
  });

  it('the owner is back and the file became one of a newer version: newer_version, no copy', async () => {
    const { storage, contractsPath, save } = await withRemnant();

    await editManifest(storage, (all) => [...all, GONE]);
    await put(
      storage.inner,
      contractsPath,
      `{"formatVersion":2,"schemaId":"${GONE.id}","edges":{}}`,
    );
    const before = await snapshot(storage);

    expect(await save()).toMatchObject({
      ok: false,
      error: { code: 'newer_version' },
      isWritten: false,
      aside: null,
    });
    expect(await snapshot(storage)).toEqual(before);
  });
});
