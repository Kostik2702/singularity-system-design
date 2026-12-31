import { describe, expect, it } from 'vitest';
import type { ProjectResult } from '@/common/types/storage/projects/project';
import { LATER_DAY, clockAt } from '@/storage/testing/clock';
import { saveSchema } from '@/storage/projects/projects';
import { saveContracts } from './contracts';
import { DIR, SCHEMAS, docOf, errorOf, put, setup, textOf, type Fixture } from './testing/room';

const MANIFEST = `${DIR}/project.json`;
const SHEET = `${SCHEMAS}/orders.json`;

async function putForeignSheet({ storage, schema }: Fixture) {
  await put(storage, SHEET, JSON.stringify({ ...schema, id: 'sch_other' }));
}

async function putContractsAsSheet({ storage }: Fixture) {
  await put(storage, SHEET, textOf(docOf('sch_other')));
}

async function putNewerSheet({ storage, schema }: Fixture) {
  await put(storage, SHEET, JSON.stringify({ ...schema, formatVersion: 99 }));
}

async function breakManifest({ storage }: Fixture) {
  await put(storage, MANIFEST, '<<<<<<< HEAD');
}

/** `project.json` gives the path of the contracts to another schema. */
async function giveContractsPath({ storage, project }: Fixture) {
  const [mine] = project.manifest.schemas;
  const taken = { id: 'sch_taker', name: 'Taker', file: 'schemas/orders.contracts.json' };
  const manifest = { ...project.manifest, schemas: [mine, { ...mine, ...taken }] };

  await put(storage, MANIFEST, JSON.stringify(manifest));
}

async function failureOf(save: Promise<ProjectResult<unknown>>) {
  const { code, foreignAt } = errorOf(await save);

  return { code, foreignAt };
}

function writeSheet({ storage, project, schema }: Fixture) {
  return failureOf(saveSchema({ adapter: storage, project }, schema, clockAt(LATER_DAY)));
}

function writeContracts({ storage, project, schema }: Fixture, schemaId = schema.id) {
  const toSave = {
    schemaId: schema.id,
    doc: docOf(schemaId),
    base: { kind: 'absent' as const },
    isUntouched: true as const,
  };

  return failureOf(saveContracts({ adapter: storage, project }, toSave, clockAt(LATER_DAY)));
}

async function prepare(...changes: ((fixture: Fixture) => Promise<void>)[]) {
  const fixture = await setup();

  for (const change of changes) {
    await change(fixture);
  }

  return fixture;
}

describe('the part a refused save of the sheet found foreign on disk', () => {
  it.each([
    ['a sheet of another schema', 'schema_mismatch', putForeignSheet],
    ['a contracts file', 'schema_mismatch', putContractsAsSheet],
    ['a sheet of a newer version', 'newer_version', putNewerSheet],
  ])('%s is named as the sheet', async (_, code, change) => {
    const fixture = await prepare(change);

    await expect(writeSheet(fixture)).resolves.toEqual({ code, foreignAt: 'schema' });
  });

  it('is named also when the reason told is project.json', async () => {
    const fixture = await prepare(putForeignSheet, breakManifest);

    await expect(writeSheet(fixture)).resolves.toEqual({
      code: 'manifest_unreadable',
      foreignAt: 'schema',
    });
  });

  it('is named for a newer previous file when the entry is gone', async () => {
    const fixture = await prepare(putNewerSheet);
    const empty = { ...fixture.project.manifest, schemas: [] };

    await put(fixture.storage, MANIFEST, JSON.stringify(empty));

    await expect(writeSheet(fixture)).resolves.toEqual({
      code: 'newer_version',
      foreignAt: 'schema',
    });
  });

  it('is absent when project.json is unreadable and the sheet is its own', async () => {
    const fixture = await prepare(breakManifest);

    await expect(writeSheet(fixture)).resolves.toEqual({
      code: 'manifest_unreadable',
      foreignAt: undefined,
    });
  });

  it('is absent when the sheet cannot be read', async () => {
    const fixture = await prepare();

    fixture.storage.failOn('readBytes', { match: SHEET });

    await expect(writeSheet(fixture)).resolves.toEqual({ code: 'io', foreignAt: undefined });
  });
});

describe('the part a refused save of the contracts found foreign on disk', () => {
  it('names the contracts for those of another schema of the project', async () => {
    const fixture = await prepare(async ({ storage, project, contractsPath }) => {
      const [mine] = project.manifest.schemas;
      const other = { ...mine, id: 'sch_other', name: 'Other', file: 'schemas/other.json' };
      const manifest = { ...project.manifest, schemas: [mine, other] };

      await put(storage, MANIFEST, JSON.stringify(manifest));
      await put(storage, contractsPath, textOf(docOf('sch_other')));
    });

    await expect(writeContracts(fixture)).resolves.toEqual({
      code: 'schema_mismatch',
      foreignAt: 'contracts',
    });
  });

  it('names the contracts for a file of a newer version', async () => {
    const fixture = await prepare(async ({ storage, schema, contractsPath }) => {
      const newer = { formatVersion: 99, schemaId: schema.id, edges: {} };

      await put(storage, contractsPath, JSON.stringify(newer));
    });

    await expect(writeContracts(fixture)).resolves.toEqual({
      code: 'newer_version',
      foreignAt: 'contracts',
    });
  });

  it('names the contracts for a path given to another schema', async () => {
    const fixture = await prepare(giveContractsPath);

    await expect(writeContracts(fixture)).resolves.toEqual({
      code: 'contracts_path_conflict',
      foreignAt: 'contracts',
    });
  });

  it.each([
    ['of another schema', 'schema_mismatch', putForeignSheet],
    ['of a newer version', 'newer_version', putNewerSheet],
  ])('names the sheet for a sheet %s', async (_, code, change) => {
    const fixture = await prepare(change);

    await expect(writeContracts(fixture)).resolves.toEqual({ code, foreignAt: 'schema' });
  });

  it('names nothing for a document of another schema', async () => {
    const fixture = await prepare();

    await expect(writeContracts(fixture, 'sch_other')).resolves.toEqual({
      code: 'schema_mismatch',
      foreignAt: undefined,
    });
  });

  it('names nothing when project.json cannot be read', async () => {
    const fixture = await prepare(breakManifest);

    await expect(writeContracts(fixture)).resolves.toEqual({
      code: 'manifest_unreadable',
      foreignAt: undefined,
    });
  });
});
