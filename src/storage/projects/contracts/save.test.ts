import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { serializeSchema } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { LATER_DAY, clockAt } from '@/storage/testing/clock';
import { loadSchema, openProject, saveSchema } from '@/storage/projects/projects';
import { learnedBase, readBase, unmarkedBase } from '@/storage/testing/contracts-base';
import { isReservedContractsName, saveContracts } from './contracts';
import {
  DIR,
  SCHEMAS,
  STAMP,
  RETRY_TIME,
  setup,
  docOf,
  textOf,
  put,
  withoutManifestRead,
  names,
  withSchemas,
  onDiskToo,
  errorOf,
} from './testing/room';

/** Operations that touched a path of the contracts files (any file of `schemas/` named like one). */
function touchedContracts(storage: ScriptedStorage): string[] {
  return storage.log
    .filter((call) => /\.contracts[.\w-]*\.json$/i.test(call.path))
    .map((call) => call.op);
}

describe('saveContracts', () => {
  it('base ours: writes the file and the two updatedAt, no copy, the schema file untouched', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const schemaBefore = await storage.readText(`${SCHEMAS}/orders.json`);
    const doc = docOf(schema.id);

    await put(storage, contractsPath, textOf(docOf(schema.id, { e_2: [] })));
    const base = await readBase(storage, project, schema.id);

    storage.log.length = 0;
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBeNull();
    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
    expect(saved.project.manifest.updatedAt).toBe(LATER_DAY);
    expect(saved.project.manifest.schemas[0]).toMatchObject({
      id: schema.id,
      name: 'Orders',
      updatedAt: LATER_DAY,
    });
    // An id of no schema: at the open below only the name keeps the file (past the log of the writes)
    await put(storage.inner, contractsPath, textOf(docOf('sch_gone')));
    expect(unwrap(await openProject(storage, DIR))).toEqual(saved.project);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(`${SCHEMAS}/orders.json`)).toBe(schemaBefore);
    expect(storage.log.filter((call) => call.op === 'writeText').map((call) => call.path)).toEqual([
      contractsPath,
      `${DIR}/project.json`,
    ]);
  });

  it('a second save with the base ours that the caller keeps never copies', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const answer = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );
    const first = unwrap(answer);

    expect(first.aside).toBeNull();
    const next = docOf(schema.id, { e_2: [{ id: 'c_2', form: 'generic', operation: 'op' }] });
    const second = unwrap(
      await saveContracts(
        { adapter: storage, project: first.project },
        { schemaId: schema.id, doc: next, base: learnedBase(answer) },
        clockAt(LATER_DAY),
      ),
    );

    expect(second.aside).toBeNull();
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(contractsPath)).toBe(textOf(next));
  });

  it('base absent and still no file: writes without a copy', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBeNull();
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.exists(contractsPath)).toBe(true);
  });

  it('base absent, the file appeared: it goes to a copy first, then ours is written', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const appeared = 'text from git pull\n';

    await put(storage, contractsPath, appeared);
    storage.log.length = 0;
    const doc = docOf(schema.id);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );
    const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

    expect(saved.aside).toBe(copy);
    expect(await storage.readText(copy)).toBe(appeared);
    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
    expect(isReservedContractsName('orders.contracts.20261218T102030Z.bak.json')).toBe(true);
    const writes = storage.log
      .filter((call) => call.op.startsWith('write'))
      .map((call) => call.path);

    expect(writes).toEqual([copy, contractsPath, `${DIR}/project.json`]);
    expect(storage.log.find((call) => call.path === copy)?.op).toBe('writeBytes');
  });

  it.each([
    ['not JSON', '{не json'],
    ['the file of another live schema', '{"formatVersion":1,"schemaId":"sch_other","edges":{}}'],
    ['a plain empty file', ''],
  ])(
    'base absent, the file that appeared is %s: kept byte for byte in the copy, never lost',
    async (_, text) => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, text);
      const saved = unwrap(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
          clockAt(LATER_DAY),
        ),
      );

      expect(saved.aside).not.toBeNull();
      expect(await storage.readText(saved.aside!)).toBe(text);
    },
  );

  it('base leftover: the same remnant goes to a copy before ours is written', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, textOf(docOf('sch_gone')));
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        {
          schemaId: schema.id,
          doc: docOf(schema.id),
          base: { kind: 'leftover', ownerId: 'sch_gone' },
        },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBe(`${SCHEMAS}/orders.contracts.${STAMP}.bak.json`);
    expect(await storage.readText(saved.aside!)).toBe(textOf(docOf('sch_gone')));
  });

  it.each([
    ['another remnant', textOf(docOf('sch_other_gone'))],
    ['a file of our own schema', textOf(docOf('SELF', { e_2: [] }))],
    ['damaged text', '{не json'],
  ])('base leftover, the owner changed to %s: copied first', async (_, text) => {
    const { storage, project, schema, contractsPath } = await setup();
    const now = text.replace('SELF', schema.id);

    await put(storage, contractsPath, now);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        {
          schemaId: schema.id,
          doc: docOf(schema.id),
          base: { kind: 'leftover', ownerId: 'sch_gone' },
        },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBe(`${SCHEMAS}/orders.contracts.${STAMP}.bak.json`);
    expect(await storage.readText(saved.aside!)).toBe(now);
  });

  it('base leftover, the file there is the very document to write: nothing to copy', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, textOf(docOf(schema.id)));
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        {
          schemaId: schema.id,
          doc: docOf(schema.id),
          base: { kind: 'leftover', ownerId: 'sch_gone' },
        },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBeNull();
  });

  it('base leftover and the file is gone by now: nothing to keep, written without a copy', async () => {
    const { storage, project, schema } = await setup();
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        {
          schemaId: schema.id,
          doc: docOf(schema.id),
          base: { kind: 'leftover', ownerId: 'sch_gone' },
        },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBeNull();
  });

  it.each([
    ['absent', { kind: 'absent' }],
    ['leftover', { kind: 'leftover', ownerId: 'sch_gone' }],
  ] as const)(
    'base %s, a file of a NEWER version appeared: refused, no copy, no write',
    async (_, base) => {
      const { storage, project, schema, contractsPath } = await setup();
      const newer = '{"formatVersion":2,"schemaId":"sch_gone","edges":{}}';

      await put(storage, contractsPath, newer);
      const manifest = await storage.readText(`${DIR}/project.json`);

      storage.log.length = 0;
      const error = errorOf(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf(schema.id), base },
          clockAt(LATER_DAY),
        ),
      );

      expect(error).toMatchObject({ code: 'newer_version', path: contractsPath });
      expect(withoutManifestRead(storage).filter((call) => call.op !== 'readBytes')).toEqual([
        { op: 'fileMark', path: contractsPath },
      ]);
      expect(await storage.readText(contractsPath)).toBe(newer);
      expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
      expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
    },
  );

  it('base ours: a file of a newer version that replaced the read one is refused, no copy', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const newer = '{"formatVersion":2,"schemaId":"x","edges":{}}';

    await put(storage, contractsPath, textOf(docOf(schema.id)));
    const base = await readBase(storage, project, schema.id);

    await put(storage, contractsPath, newer);
    const error = errorOf(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id, { e_2: [] }), base },
        clockAt(LATER_DAY),
      ),
    );

    expect(error).toMatchObject({ code: 'newer_version', path: contractsPath });
    expect(await storage.readText(contractsPath)).toBe(newer);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it.each([
    ['ours', unmarkedBase(docOf('sch_any'))],
    ['absent', { kind: 'absent' }],
    ['leftover', { kind: 'leftover', ownerId: 'sch_gone' }],
  ] as const)(
    'base %s, the document is of another schema: refused before any read or write (schema_mismatch)',
    async (_, base) => {
      const { storage, project, schema, contractsPath } = await setup();
      const before = textOf(docOf(schema.id));

      await put(storage, contractsPath, before);
      const manifest = await storage.readText(`${DIR}/project.json`);

      storage.log.length = 0;
      const error = errorOf(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf('sch_gone'), base },
          clockAt(LATER_DAY),
        ),
      );

      expect(error).toMatchObject({
        code: 'schema_mismatch',
        path: contractsPath,
        schemaId: 'sch_gone',
      });
      expect(storage.log).toEqual([]);
      expect(await storage.readText(contractsPath)).toBe(before);
      expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
    },
  );

  it('a failed copy: the file is not written, the error is returned, nothing else changes', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const appeared = 'appeared\n';

    await put(storage, contractsPath, appeared);
    const manifest = await storage.readText(`${DIR}/project.json`);

    storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    const error = errorOf(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(error.code).toBe('io');
    expect(await storage.readText(contractsPath)).toBe(appeared);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
  });

  it('a failed write of the file: the error is returned, the old text stands', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const old = textOf(docOf(schema.id));

    await put(storage, contractsPath, old);
    const manifest = await storage.readText(`${DIR}/project.json`);
    const base = await readBase(storage, project, schema.id);

    storage.failOn('writeText', { match: contractsPath });
    const error = errorOf(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id, { e_2: [] }), base },
        clockAt(LATER_DAY),
      ),
    );

    expect(error).toMatchObject({ code: 'io', path: contractsPath });
    expect(await storage.readText(contractsPath)).toBe(old);
    expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
  });

  it('a failed read of the disk with a base other than ours: error, nothing written', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'x');
    storage.failOn('readBytes', { match: contractsPath });
    expect(
      errorOf(
        await saveContracts(
          { adapter: storage, project },
          { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        ),
      ).code,
    ).toBe('io');
    expect(await storage.readText(contractsPath)).toBe('x');
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it('when project.json fails after the file was written, the file stands and the error is returned', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    storage.failOn('writeText', { match: `${DIR}/project.json` });
    const doc = docOf(schema.id);
    const error = errorOf(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: unmarkedBase(doc) },
        clockAt(LATER_DAY),
      ),
    );

    expect(error.code).toBe('io');
    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
  });

  it('only the stamp failed, the file appeared meanwhile: written is true and the copy is told', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const appeared = textOf(docOf(schema.id, { e_9: [] }));

    await put(storage, contractsPath, appeared);
    storage.failOn('writeText', { match: `${DIR}/project.json` });
    const doc = docOf(schema.id);
    const failure = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc, base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(failure).toMatchObject({
      ok: false,
      error: { code: 'io', path: `${DIR}/project.json` },
      isWritten: true,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
    expect(await storage.readText(contractsPath)).toBe(textOf(doc));
    expect(await storage.readText(`${SCHEMAS}/orders.contracts.${STAMP}.bak.json`)).toBe(appeared);
  });

  it('only the stamp failed, the base is ours: written is true and there is no copy', async () => {
    const { storage, project, schema } = await setup();

    storage.failOn('writeText', { match: `${DIR}/project.json` });
    const failure = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: unmarkedBase(docOf(schema.id)) },
      clockAt(LATER_DAY),
    );

    expect(failure).toMatchObject({ ok: false, isWritten: true, aside: null });
  });

  it('a failure before the file was written is not written: no copy, or the copy that is already there', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const doc = docOf(schema.id);

    // The file itself fails with the base ours
    storage.failOn('writeText', { match: contractsPath });
    expect(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: unmarkedBase(doc) },
        clockAt(LATER_DAY),
      ),
    ).toMatchObject({ ok: false, isWritten: false, aside: null });
    // The copy fails: nothing was written
    await put(storage, contractsPath, 'old');
    storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    expect(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    ).toMatchObject({ ok: false, isWritten: false, aside: null });
    expect(await storage.readText(contractsPath)).toBe('old');
  });

  it('the copy was made and the file itself failed: written is false, the copy is named', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'old');
    storage.failOn('writeText', { match: contractsPath });
    const failure = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(failure).toMatchObject({
      ok: false,
      isWritten: false,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
    expect(await storage.readText(contractsPath)).toBe('old');
  });

  describe('the repeat after a failed file reuses the copy that is already there', () => {
    const copies = async (storage: StorageAdapter) =>
      (await names(storage)).filter((name) => name.endsWith('.bak.json'));

    it('failed file, failed file, success: one copy, the same path in every result', async () => {
      const { storage, project, schema, contractsPath } = await setup();
      const doc = docOf(schema.id);

      await put(storage, contractsPath, 'old');
      const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

      storage.failOn('writeText', { match: contractsPath });
      const first = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      );

      expect(first).toMatchObject({ ok: false, isWritten: false, aside: copy });
      // Later by the clock: another copy would get another name
      storage.failOn('writeText', { match: contractsPath });
      const second = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        { now: () => new Date(RETRY_TIME), reuseAside: copy },
      );

      expect(second).toMatchObject({ ok: false, isWritten: false, aside: copy });
      const third = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        { now: () => new Date(RETRY_TIME), reuseAside: copy },
      );

      expect(third).toMatchObject({ ok: true, value: { aside: copy } });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
      expect(await storage.readText(copy)).toBe('old');
      expect(await storage.readText(contractsPath)).toBe(textOf(doc));
    });

    it('the file changed between the attempts: a copy of its own, the old one stays', async () => {
      const { storage, project, schema, contractsPath } = await setup();
      const doc = docOf(schema.id);

      await put(storage, contractsPath, 'old');
      const first = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

      storage.failOn('writeText', { match: contractsPath });
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      );
      // The same length, so a comparison of lengths alone would call it the same file
      await put(storage, contractsPath, 'olt');
      const saved = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: { kind: 'absent' } },
        { now: () => new Date(RETRY_TIME), reuseAside: first },
      );
      const second = `${SCHEMAS}/orders.contracts.20261218T102045Z.bak.json`;

      expect(saved).toMatchObject({ ok: true, value: { aside: second } });
      expect(await storage.readText(first)).toBe('old');
      expect(await storage.readText(second)).toBe('olt');
      expect(await copies(storage)).toHaveLength(2);
    });

    it('the copy is gone or cannot be read: a new copy, as before', async () => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, 'old');
      const gone = `${SCHEMAS}/orders.contracts.20200101T000000Z.bak.json`;
      const saved = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        { ...clockAt(LATER_DAY), reuseAside: gone },
      );

      expect(saved).toMatchObject({
        ok: true,
        value: { aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json` },
      });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
    });

    it('a reuseAside without a copy to make (base ours) changes nothing', async () => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, textOf(docOf(schema.id, { e_2: [] })));
      const base = await readBase(storage, project, schema.id);
      const kept = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

      await storage.writeBytes(kept, new TextEncoder().encode('old'));
      const saved = await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base },
        { ...clockAt(LATER_DAY), reuseAside: kept },
      );

      expect(saved).toMatchObject({ ok: true, value: { aside: null } });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
    });
  });

  it('a success carries no written flag and the copy, as before', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'old');
    const saved = await saveContracts(
      { adapter: storage, project },
      { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
      clockAt(LATER_DAY),
    );

    expect(saved).toMatchObject({
      ok: true,
      value: { aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json` },
    });
    expect(saved).not.toHaveProperty('isWritten');
  });

  it('saving the sheet does not write the contracts file, saving the contracts does not write the sheet', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const doc = docOf(schema.id);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc, base: unmarkedBase(doc) },
        clockAt(LATER_DAY),
      ),
    );
    const contractsBytes = await storage.readText(contractsPath);

    storage.log.length = 0;

    const sheet = unwrap(await loadSchema(storage, saved.project, schema.id));

    unwrap(
      await saveSchema(
        { adapter: storage, project: saved.project },
        { ...sheet, name: 'Renamed' },
        clockAt(LATER_DAY),
      ),
    );
    expect(touchedContracts(storage)).toEqual([]);
    expect(await storage.readText(contractsPath)).toBe(contractsBytes);

    storage.log.length = 0;
    unwrap(
      await saveContracts(
        { adapter: storage, project: saved.project },
        { schemaId: schema.id, doc, base: unmarkedBase(doc) },
        clockAt(LATER_DAY),
      ),
    );
    expect(
      storage.log.filter((call) => call.op === 'writeText').map((call) => call.path),
    ).not.toContain(`${SCHEMAS}/orders.json`);
  });

  it('copy names: the first clash gives exactly -2, not -3', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const base = `${SCHEMAS}/orders.contracts.${STAMP}`;

    await put(storage, `${base}.bak.json`, 'first');
    await put(storage, contractsPath, 'appeared');
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBe(`${base}-2.bak.json`);
    expect(await storage.readText(`${base}-2.bak.json`)).toBe('appeared');
  });

  it('copy names: -2, -3 on a clash, without case', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const base = `orders.contracts.${STAMP}`;

    await put(storage, `${SCHEMAS}/${base}.bak.json`, 'first');
    await put(storage, `${SCHEMAS}/ORDERS.CONTRACTS.${STAMP}-2.BAK.JSON`, 'second');
    await put(storage, contractsPath, 'appeared');
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBe(`${SCHEMAS}/${base}-3.bak.json`);
    expect(await storage.readText(`${SCHEMAS}/${base}.bak.json`)).toBe('first');
  });

  it('the copy lies next to a schema in a subfolder of schemas/', async () => {
    const { storage, project, schema } = await setup();

    await storage.mkdir(`${SCHEMAS}/sub`);
    const deep = withSchemas(project, [
      { id: schema.id, file: 'schemas/sub/orders.json', name: 'Orders' },
    ]);

    await put(storage, `${SCHEMAS}/sub/orders.json`, serializeSchema(schema));
    await put(storage, `${SCHEMAS}/sub/orders.contracts.json`, 'appeared');
    await onDiskToo(storage, deep);
    const saved = unwrap(
      await saveContracts(
        { adapter: storage, project: deep },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(saved.aside).toBe(`${SCHEMAS}/sub/orders.contracts.${STAMP}.bak.json`);
  });
});

describe('saveContracts with a contracts file in place of the schema file', () => {
  it.each([
    ['of another schema, the entry whole', { owner: 'sch_other', manifest: 'whole' }],
    ['of the schema itself, the entry whole', { owner: null, manifest: 'whole' }],
    ['of another schema, no project.json', { owner: 'sch_other', manifest: 'absent' }],
  ])('%s: refused, nothing is written', async (_, { owner, manifest }) => {
    const { storage, project, schema, contractsPath } = await setup();
    const schemaPath = `${SCHEMAS}/orders.json`;
    const schemaId = owner ?? schema.id;

    // The two files of the pair swapped their names
    await put(storage, contractsPath, await storage.readText(schemaPath));
    await put(storage, schemaPath, textOf(docOf(schemaId)));

    if (manifest === 'absent') {
      await storage.remove(`${DIR}/project.json`);
    }

    storage.log.length = 0;
    const error = errorOf(
      await saveContracts(
        { adapter: storage, project },
        { schemaId: schema.id, doc: docOf(schema.id), base: { kind: 'absent' } },
        clockAt(LATER_DAY),
      ),
    );

    expect(error).toEqual({
      code: 'schema_mismatch',
      path: schemaPath,
      schemaId,
      holds: { name: '', isListed: false },
      foreignAt: 'schema',
    });
    expect(storage.log.filter((call) => call.op.startsWith('write'))).toEqual([]);
  });
});
