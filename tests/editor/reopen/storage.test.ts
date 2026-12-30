// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { loadSchema, openProject, renameSchema, saveSchema } from '@/storage/projects';
import {
  DIR,
  TempDisk,
  CONTRACTS_PATH_X,
  calm,
  folder,
  ok,
  openScreen,
  putProject,
  watch,
} from './support';

async function closed() {
  const disk = new TempDisk();

  await putProject(disk.inner, DIR);

  return { disk, files: folder(disk.inner, DIR) };
}

describe('S-5 the first of two opens is late, and the project is written already', () => {
  it.each([
    ['the read of project.json', { op: 'readText', path: `${DIR}/project.json`, file: 'x.json' }],
    ['the list of the project folder', { op: 'list', path: DIR, file: 'project.json' }],
    ['the list of schemas/', { op: 'list', path: `${DIR}/schemas`, file: 'x.json' }],
  ] as const)('it stands at %s', async (_where, { op, path, file }) => {
    const { disk, files } = await closed();
    const project = ok(await openProject(disk, DIR));
    const parked = disk.hold(op, (filePath) => filePath === path);
    const open = watch(openProject(disk, DIR), 'opened');

    await calm();
    expect(parked.reached()).toBe(true);
    const write = disk.hold('writeText', `/${file}`, 'temp');
    const renaming = watch(
      renameSchema({ adapter: disk, project }, { schemaId: CONTRACTS_PATH_X.id, name: 'Renamed' }),
      'the renaming',
    );

    await calm();
    parked.release();
    await calm();
    expect(disk.stolen).toEqual([]);
    write.release();
    ok(await renaming.end());
    ok(await open.end());
    expect(disk.stolen).toEqual([]);
    expect(await files.json(CONTRACTS_PATH_X.file)).toMatchObject({ name: 'Renamed' });
    expect((await files.manifest()).schemas.map((entry) => entry.name)).toEqual(['Renamed', 'Y']);
    expect(await files.temps()).toEqual([]);
  });
});

const LEFT = ['.project.json.k1a.tmp', '.x.json.k1b.tmp'];
const FOREIGN = ['notes.tmp', '.hidden.tmp', '.gitignore'];

describe('S-9 the leftovers go at the first open, what is not ours stays', () => {
  it.each(['nothing is written', 'the final save is held, and let go after the call'] as const)(
    '%s',
    async (going) => {
      const screen = await openScreen({ autosave: true });
      const { inner } = screen.disk;

      for (const at of [DIR, `${DIR}/schemas`]) {
        for (const name of [...LEFT, ...FOREIGN]) {
          await inner.writeText(`${at}/${name}`, name);
        }

        await inner.mkdir(`${at}/.dirnamed.k4.tmp`);
        await inner.mkdir(`${at}/nested`);
        await inner.writeText(`${at}/nested/.deep.json.k3.tmp`, 'deep');
      }

      const before = await screen.files.all();

      expect(
        Object.keys(before).filter((key) => LEFT.some((suffix) => key.endsWith(suffix))),
      ).toHaveLength(4);
      const isBusy = going !== 'nothing is written';

      if (isBusy) {
        screen.addNode('N');
      }

      const held = screen.disk.hold('writeText', '/x.json', 'temp');
      const open = screen.closeAndOpen();

      await calm();
      expect(held.reached()).toBe(isBusy);
      held.release();
      ok(await open.end());

      const kept = Object.keys(before).filter(
        (key) => !LEFT.some((suffix) => key.endsWith(suffix)),
      );
      const after = await screen.files.all();

      expect(Object.keys(after).sort()).toEqual(kept.sort());

      for (const name of kept.filter(
        (path) => FOREIGN.some((file) => path.endsWith(file)) || path.includes('.deep'),
      )) {
        expect(after[name]).toBe(before[name]);
      }

      for (const at of [DIR, `${DIR}/schemas`]) {
        expect(await inner.exists(`${at}/.dirnamed.k4.tmp`)).toBe(true);
      }

      expect((await screen.files.nodes()).includes('N')).toBe(isBusy);
    },
  );
});

describe('S-10 a cleanup that is refused stops neither the open nor the next save', () => {
  it.each([
    [
      'the removal of the leftover in P',
      { op: 'remove', path: `${DIR}/.p.json.k1a.tmp`, stays: '.p.json.k1a.tmp' },
    ],
    ['the list of P', { op: 'list', path: DIR, stays: '.p.json.k1a.tmp' }],
    [
      'the list of schemas/ of the cleanup',
      { op: 'list', path: `${DIR}/schemas`, stays: '.x.json.k1b.tmp' },
    ],
  ] as const)('%s', async (_what, { op, path, stays }) => {
    const { disk, files } = await closed();

    await disk.inner.writeText(`${DIR}/.p.json.k1a.tmp`, 'left');
    await disk.inner.writeText(`${DIR}/schemas/.x.json.k1b.tmp`, 'left');
    disk.failOn(op, (filePath) => filePath === path, 1);
    const project = ok(await watch(openProject(disk, DIR), 'opened').end());
    const schema = ok(await loadSchema(disk, project, CONTRACTS_PATH_X.id));
    const node = { id: 'n_N', type: 'service', name: 'N' } as (typeof schema.nodes)[number];
    const edited = {
      ...schema,
      nodes: [...schema.nodes, node],
      layout: { ...schema.layout, nodes: { ...schema.layout.nodes, n_N: { x: 9, y: 9 } } },
    };

    ok(await watch(saveSchema({ adapter: disk, project }, edited), 'the save').end());
    expect(await files.nodes()).toContain('N');
    expect(await files.temps()).toEqual([stays]);
  });
});
