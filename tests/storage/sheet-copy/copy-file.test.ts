// The copy as a file: its name, its neighbours, and what the project does with it later.
import { describe, expect, it, vi } from 'vitest';
import { createSchema, deleteSchema, loadSchema, openProject } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import {
  type Files,
  SCHEMA_A,
  SCHEMA_B,
  contractsOf,
} from '@tests/storage/contracts/delete-schema-owner/documents';
import { removeWorldsAfterEach } from '@tests/storage/contracts/delete-schema-owner/world';
import {
  FIRST_COPY,
  FOREIGN,
  OPENED,
  STAMP,
  at,
  copiesIn,
  oneCopyOf,
  openSheet,
  openWindow,
  outcomeOf,
  raw,
  rawOf,
} from './support';

vi.mock(
  '@tauri-apps/plugin-fs',
  async () => (await import('@/storage/adapters/tauri/fake-plugin-fs')).fsModule,
);
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

removeWorldsAfterEach();

describe('the name of the copy', () => {
  it.each<[string, { file: string; taken: string[]; copy: string }]>([
    ['x.json', { file: 'x.json', taken: [], copy: `x.${STAMP}.bak.json` }],
    ['X.JSON', { file: 'X.JSON', taken: [], copy: `X.${STAMP}.bak.json` }],
    ['x without an extension', { file: 'x', taken: [], copy: `x.${STAMP}.bak.json` }],
    [
      'x.json beside a copy in capitals',
      { file: 'x.json', taken: [`X.${STAMP}.BAK.JSON`], copy: `x.${STAMP}-2.bak.json` },
    ],
    [
      'x.json beside two copies',
      {
        file: 'x.json',
        taken: [`x.${STAMP}.bak.json`, `x.${STAMP}-2.bak.json`],
        copy: `x.${STAMP}-3.bak.json`,
      },
    ],
    [
      'a name whose accent is a letter of its own',
      {
        file: 'e\u0301.json',
        taken: [`\u00e9.${STAMP}.bak.json`],
        copy: `e\u0301.${STAMP}-2.bak.json`,
      },
    ],
  ])('of %s', async (_name, { file, taken, copy }) => {
    const files: Files = Object.fromEntries(taken.map((name) => [name, 'theirs']));
    const { world, window } = await openSheet({ file, files });

    await world.put(file, FOREIGN);
    await window.editAndSave();
    const { [copy]: made, ...others } = await copiesIn(world);

    expect(window.named).toEqual([{ path: world.path(copy) }]);
    expect(made).toBe(raw(FOREIGN));
    expect(others).toEqual(files);
  });

  it('a sheet in a folder below is copied in that folder', async () => {
    const { world, window } = await openSheet();

    await world.storage.inner.mkdir(world.path('sub'));
    await world.put('sub/x.json', FOREIGN);
    await world.writeEntries([[SCHEMA_A[0], 'schemas/sub/x.json'], SCHEMA_B]);
    await window.editAndSave();

    expect(window.named).toEqual([{ path: world.path(`sub/x.${STAMP}.bak.json`) }]);
    expect(await rawOf(world, `sub/x.${STAMP}.bak.json`)).toBe(raw(FOREIGN));
  });
});

describe.each(['tauri adapter', 'disk'] as const)('on the %s', (kind) => {
  it('the copy holds the very bytes, and a second save makes none', async () => {
    const { world, window } = await openSheet({ kind });

    await world.put('a.json', FOREIGN);
    await window.editAndSave();
    await window.editAndSave();

    expect(await outcomeOf(window)).toEqual(oneCopyOf(FOREIGN));
  });

  it('the sheet opened with a BOM is known', async () => {
    const { window } = await openSheet({ kind, sheet: `\uFEFF${OPENED}` });

    await window.editAndSave();

    expect((await outcomeOf(window)).copies).toEqual({});
  });
});

describe('the project goes on beside the copy', () => {
  it('a new schema takes its own name, and the removal of the old one leaves the copy', async () => {
    const files = { 'a.contracts.json': contractsOf('sch_a') };
    const { world, window } = await openSheet({ files });

    await world.put('a.json', FOREIGN);
    await window.editAndSave();
    const reopened = unwrap(await openProject(world.storage, world.dir));
    const created = unwrap(
      await createSchema({ adapter: world.storage, project: reopened }, 'A', at),
    );
    const { project, schema } = created;
    const loaded = await loadSchema(world.storage, project, schema.id);

    unwrap(await deleteSchema({ adapter: world.storage, project }, SCHEMA_A[0], at));
    const names = await world.names();

    expect(reopened.manifest.schemas.map(({ id }) => id)).toEqual(['sch_a', 'sch_b']);
    expect(loaded.ok).toBe(true);
    expect((await world.entries()).map(([id]) => id)).toEqual(['sch_b', schema.id]);
    expect(await rawOf(world, FIRST_COPY)).toBe(raw(FOREIGN));
    expect(names).not.toContain('a.json');
    expect(names).not.toContain('a.contracts.json');
  });

  it('a new schema is saved for the first time without a copy', async () => {
    const { world, window } = await openSheet();
    const place = { adapter: world.storage, project: window.project };
    const answer = await createSchema(place, 'Fresh', at);
    const { project, schema } = unwrap(answer);

    Object.assign(window, { project, schema, known: answer.sheet });
    const saved = await window.editAndSave();

    expect(saved.ok).toBe(true);
    expect(saved.sheet).not.toHaveProperty('copy');
    expect(await copiesIn(world)).toEqual({});
  });

  it('another window opens the sheet of the first one and saves it without a copy', async () => {
    const { world, window } = await openSheet();

    await world.put('a.json', FOREIGN);
    await window.editAndSave();
    const second = await openWindow(world);

    await second.editAndSave();

    expect(second.named).toEqual([]);
    expect(Object.keys(await copiesIn(world))).toEqual([FIRST_COPY]);
  });
});
