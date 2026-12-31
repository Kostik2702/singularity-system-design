import { describe, expect, it } from 'vitest';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { unwrap } from '@/storage/testing/results';
import { LATER_DAY, clockAt } from '@/storage/testing/clock';
import { loadContracts, setAsideContracts } from './contracts';
import {
  DIR,
  SCHEMAS,
  STAMP,
  RETRY_TIME,
  setup,
  docOf,
  textOf,
  put,
  names,
  withSchemas,
  onDiskToo,
  errorOf,
} from './testing/room';

describe('setAsideContracts', () => {
  it('copies the present file next to it, then writes an empty one', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const damaged = '{не json';

    await put(storage, contractsPath, damaged);
    storage.log.length = 0;
    const result = unwrap(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );
    const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

    expect(result.aside).toBe(copy);
    expect(result.doc).toEqual({ formatVersion: 1, schemaId: schema.id, edges: {} });
    expect(await storage.readText(copy)).toBe(damaged);
    expect(await storage.readText(contractsPath)).toBe(textOf(result.doc));
    expect(result.project.manifest.updatedAt).toBe(LATER_DAY);
    expect(
      storage.log.filter((call) => call.op.startsWith('write')).map((call) => call.path),
    ).toEqual([copy, contractsPath, `${DIR}/project.json`]);
    expect(
      unwrap(await loadContracts({ adapter: storage, project: result.project }, schema.id)),
    ).toEqual({
      kind: 'ours',
      doc: result.doc,
    });
  });

  it('with no file there is no copy, the empty file is written', async () => {
    const { storage, project, schema } = await setup();
    const result = unwrap(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect(result.aside).toBeNull();
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it('the file of another live schema is copied and replaced by our empty one', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const foreign = textOf(docOf('sch_other'));
    const crowded = withSchemas(project, [
      ...project.manifest.schemas,
      { id: 'sch_other', file: 'schemas/other.json', name: 'Other' },
    ]);

    await put(storage, contractsPath, foreign);
    const result = unwrap(
      await setAsideContracts(
        { adapter: storage, project: crowded },
        schema.id,
        clockAt(LATER_DAY),
      ),
    );

    expect(await storage.readText(result.aside!)).toBe(foreign);
    expect(await storage.readText(contractsPath)).toBe(textOf(result.doc));
  });

  it('the first clash of a name gives exactly -2, not -3', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const base = `${SCHEMAS}/orders.contracts.${STAMP}`;

    await put(storage, `${base}.bak.json`, 'one');
    await put(storage, contractsPath, 'two');
    const result = unwrap(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect(result.aside).toBe(`${base}-2.bak.json`);
    expect(await storage.readText(`${base}-2.bak.json`)).toBe('two');
  });

  it('the name does not clash with an existing copy: -2, -3', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const base = `${SCHEMAS}/orders.contracts.${STAMP}`;

    await put(storage, `${base}.bak.json`, 'one');
    await put(storage, `${base}-2.bak.json`, 'two');
    await put(storage, contractsPath, 'three');
    const result = unwrap(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect(result.aside).toBe(`${base}-3.bak.json`);
    expect(await storage.readText(`${base}.bak.json`)).toBe('one');
    expect(await storage.readText(`${base}-2.bak.json`)).toBe('two');
    expect(await storage.readText(result.aside!)).toBe('three');
  });

  it('a failed copy changes nothing on disk', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, '{не json');
    const manifest = await storage.readText(`${DIR}/project.json`);

    storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    expect(
      errorOf(await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)))
        .code,
    ).toBe('io');
    expect(await storage.readText(contractsPath)).toBe('{не json');
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
    expect(await storage.readText(`${DIR}/project.json`)).toBe(manifest);
  });

  it('a file of a newer version is refused: no copy, no empty file', async () => {
    const { storage, project, schema, contractsPath } = await setup();
    const newer = '{"formatVersion":2,"schemaId":"x","edges":{}}';

    await put(storage, contractsPath, newer);
    const error = errorOf(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect(error).toMatchObject({ code: 'newer_version', path: contractsPath });
    expect(await storage.readText(contractsPath)).toBe(newer);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it('when the empty file cannot be written the copy is already there and the old text stands', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'old');
    storage.failOn('writeText', { match: contractsPath });
    expect(
      errorOf(await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)))
        .code,
    ).toBe('io');
    expect(await storage.readText(contractsPath)).toBe('old');
    expect(await names(storage)).toContain(`orders.contracts.${STAMP}.bak.json`);
  });

  it('only the stamp failed: written is true, the empty file and the copy are there', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, '{не json');
    storage.failOn('writeText', { match: `${DIR}/project.json` });
    const failure = await setAsideContracts(
      { adapter: storage, project },
      schema.id,
      clockAt(LATER_DAY),
    );

    expect(failure).toMatchObject({
      ok: false,
      error: { code: 'io', path: `${DIR}/project.json` },
      isWritten: true,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
    expect(await storage.readText(`${SCHEMAS}/orders.contracts.${STAMP}.bak.json`)).toBe(
      '{не json',
    );
    expect(JSON.parse(await storage.readText(contractsPath))).toMatchObject({
      schemaId: schema.id,
      edges: {},
    });
  });

  it('only the stamp failed and there was no file: written is true, no copy', async () => {
    const { storage, project, schema } = await setup();

    storage.failOn('writeText', { match: `${DIR}/project.json` });
    expect(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    ).toMatchObject({
      ok: false,
      isWritten: true,
      aside: null,
    });
  });

  describe('the repeat after a failed empty file reuses the copy that is already there', () => {
    const copies = async (storage: StorageAdapter) =>
      (await names(storage)).filter((name) => name.endsWith('.bak.json'));

    it('failed file, failed file, success: one copy, the empty file written at last', async () => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, 'broken');
      const copy = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

      storage.failOn('writeText', { match: contractsPath });
      expect(
        await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
      ).toMatchObject({
        ok: false,
        isWritten: false,
        aside: copy,
      });
      storage.failOn('writeText', { match: contractsPath });
      const again = { now: () => new Date(RETRY_TIME), reuseAside: copy };

      expect(
        await setAsideContracts({ adapter: storage, project }, schema.id, again),
      ).toMatchObject({
        ok: false,
        isWritten: false,
        aside: copy,
      });
      const done = await setAsideContracts({ adapter: storage, project }, schema.id, again);

      expect(done).toMatchObject({ ok: true, value: { aside: copy } });
      expect(await copies(storage)).toEqual([`orders.contracts.${STAMP}.bak.json`]);
      expect(await storage.readText(copy)).toBe('broken');
    });

    it('the file changed between the attempts: a copy of its own, the old one stays', async () => {
      const { storage, project, schema, contractsPath } = await setup();

      await put(storage, contractsPath, 'broken');
      const first = `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`;

      storage.failOn('writeText', { match: contractsPath });
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY));
      await put(storage, contractsPath, 'brokeN');
      const done = await setAsideContracts({ adapter: storage, project }, schema.id, {
        now: () => new Date(RETRY_TIME),
        reuseAside: first,
      });
      const second = `${SCHEMAS}/orders.contracts.20261218T102045Z.bak.json`;

      expect(done).toMatchObject({ ok: true, value: { aside: second } });
      expect(await storage.readText(first)).toBe('broken');
      expect(await storage.readText(second)).toBe('brokeN');
    });
  });

  it('a failure before the empty file is not written; after a copy it names the copy', async () => {
    const { storage, project, schema, contractsPath } = await setup();

    await put(storage, contractsPath, 'old');
    storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    expect(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    ).toMatchObject({
      ok: false,
      isWritten: false,
      aside: null,
    });
    const second = await setup();

    await put(second.storage, second.contractsPath, 'old');
    second.storage.failOn('writeText', { match: second.contractsPath });
    expect(
      await setAsideContracts(
        { adapter: second.storage, project: second.project },
        second.schema.id,
        clockAt(LATER_DAY),
      ),
    ).toMatchObject({
      ok: false,
      isWritten: false,
      aside: `${SCHEMAS}/orders.contracts.${STAMP}.bak.json`,
    });
  });
});

describe('setAsideContracts with a contracts file in place of the schema file', () => {
  async function setupOccupied() {
    const fixture = await setup();

    await put(fixture.storage, fixture.contractsPath, '{damaged');
    await put(fixture.storage, `${SCHEMAS}/orders.json`, textOf(docOf(fixture.schema.id)));
    fixture.storage.log.length = 0;

    return fixture;
  }

  it('is refused before the copy and the write', async () => {
    const { storage, project, schema } = await setupOccupied();

    const error = errorOf(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect(error).toEqual({
      code: 'schema_mismatch',
      path: `${SCHEMAS}/orders.json`,
      schemaId: schema.id,
      holds: { name: '', isListed: false },
      foreignAt: 'schema',
    });
    expect(storage.log.filter((call) => call.op.startsWith('write'))).toEqual([]);
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });

  it('a schema whose entry is gone is answered as lost, not as mismatched', async () => {
    const { storage, project, schema } = await setupOccupied();

    await onDiskToo(storage, withSchemas(project, []));

    const error = errorOf(
      await setAsideContracts({ adapter: storage, project }, schema.id, clockAt(LATER_DAY)),
    );

    expect(error).toMatchObject({ code: 'schema_not_found', isSchemaLost: true });
    expect(await names(storage)).toEqual(['orders.contracts.json', 'orders.json']);
  });
});
