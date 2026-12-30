// SSD-804 (tester): the screen of a project whose folder holds the contracts of a schema of another git branch, under the
// name of the open schema. Scenarios S-8, S-9, S-11, S-16, S-18, S-19 of the ticket. "Alpha" is the open schema.
import { describe, expect, it, vi } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { openProject } from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { addContract, docOf, http, moveNode, world } from '@tests/editor/session-contracts/support';
import type { World } from '@tests/editor/session-contracts/support';

/** The contracts of the other branch: a BOM, CRLF, a key the application does not know. */
const branch = (tag: string) =>
  `\uFEFF${JSON.stringify({ 'x-team': tag, ...docOf(`sch_${tag}`) }, null, 2).replaceAll('\n', '\r\n')}`;
const FILE_F = branch('feature');
const until = (check: () => void | Promise<void>) =>
  vi.waitFor(check, { timeout: 5000, interval: 5 });
const status = (w: World) => w.open().persistence.status;
const notice = (w: World) => w.session.getSnapshot().notice;
const pathOf = (w: World, name: string) => w.storage.join(w.project.dir, 'schemas', name);
const copyNames = async (w: World) =>
  (await w.names()).filter((name) => name.endsWith('.bak.json')).sort();
const copies = async (w: World) =>
  Promise.all((await copyNames(w)).map((name) => disk(w, pathOf(w, name))));
/** Past `readText`, which drops a BOM. */
const disk = async (w: World, path = w.cPath) =>
  new TextDecoder('utf-8', { ignoreBOM: true }).decode(await w.storage.inner.readBytes(path));
const add = (w: World, id = 'new_1') => addContract(w, 'e1', http(id, { path: `/${id}` }));
const save = (w: World) => w.open().persistence.save();

/** The ids of the contracts of Alpha on the disk. */
async function idsOnDisk(w: World): Promise<string[]> {
  const doc = JSON.parse(await disk(w)) as {
    schemaId: string;
    edges: Record<string, Contract[]>;
  };

  expect(doc.schemaId).toBe(w.alphaId);

  return Object.values(doc.edges).flatMap((list) => list.map((c) => c.id));
}

/** Alpha with the file of F in the place of its contracts, the view entered and empty. */
async function overF(options: Parameters<typeof world>[0] = {}): Promise<World> {
  const w = await world({ index: {}, c: FILE_F, ...options });

  await w.open().contracts.enter();
  const phase = w.phase();

  expect(phase.kind === 'ready' && phase.doc.edges).toEqual({});
  expect(notice(w)).toBeNull();

  return w;
}

describe('S-8, S-9: a failure of the copy or of the file after it', () => {
  it('S-8 the copy is not written: F is whole, a common error, the edit stays; then one copy', async () => {
    const w = await overF();

    w.storage.failOn('writeBytes', { match: (path) => path.endsWith('.bak.json') });
    add(w);
    await save(w);
    expect(status(w)).toBe('error');
    expect(await disk(w)).toBe(FILE_F);
    expect(await copyNames(w)).toEqual([]);
    expect(notice(w)).toBeNull();
    expect(w.open().persistence.hasUnsavedChanges()).toBe(true);
    await save(w);
    expect(status(w)).toBe('saved');
    expect(await copies(w)).toEqual([FILE_F]);
    expect(await idsOnDisk(w)).toEqual(['new_1']);
    expect(notice(w)).toEqual({
      kind: 'contractsAside',
      path: pathOf(w, (await copyNames(w))[0]!),
      other: 'unknown',
    });
  });

  it.each<[string, string | null, number]>([
    ['nothing was changed', null, 1],
    ['the contracts of a third schema lie there', branch('third'), 2],
  ])('S-9 the copy is there, the file is not written; before the repeat %s', async (_l, now, n) => {
    const w = await overF();

    w.storage.failOn('writeText', { match: w.cPath });
    add(w);
    await save(w);
    expect(status(w)).toBe('error');
    expect(await copies(w)).toEqual([FILE_F]);
    expect(await disk(w)).toBe(FILE_F);
    expect(notice(w)).toBeNull();
    const [first] = await copyNames(w);

    if (now !== null) {
      await w.putOutside(now);
    }

    await save(w);
    expect(status(w)).toBe('saved');
    expect(await copyNames(w)).toHaveLength(n);
    expect((await copies(w)).sort()).toEqual([FILE_F, ...(now === null ? [] : [now])].sort());
    expect(await idsOnDisk(w)).toEqual(['new_1']);
    const told = notice(w);

    if (told?.kind !== 'contractsAside') {
      throw new Error(`the message is ${told?.kind}`);
    }

    expect(told.path === pathOf(w, first!)).toBe(now === null);
    expect(await disk(w, told.path)).toBe(now ?? FILE_F);
  });
});

it('S-11 the contracts and the copy are written, project.json is not: the repeat makes no copy', async () => {
  const w = await overF();
  const manifest = w.storage.join(w.project.dir, 'project.json');
  let written = false;

  w.storage.failOn('writeText', {
    match: (path) => {
      if (path === w.cPath) {
        written = true;
      }

      return written && path === manifest;
    },
  });
  add(w);
  await save(w);
  expect(written).toBe(true);
  expect(status(w)).toBe('error');
  expect(await copies(w)).toEqual([FILE_F]);
  expect(await idsOnDisk(w)).toEqual(['new_1']);
  const path = pathOf(w, (await copyNames(w))[0]!);

  expect(notice(w)).toEqual({ kind: 'contractsAside', path, other: 'unknown' });
  await save(w);
  expect(status(w)).toBe('saved');
  expect(await copies(w)).toEqual([FILE_F]);
});

it('the message comes once: the next writes make neither a copy nor a message', async () => {
  const w = await overF();

  add(w);
  await save(w);
  expect(notice(w)?.kind).toBe('contractsAside');
  w.session.report(null);

  for (const id of ['new_2', 'new_3']) {
    add(w, id);
    await save(w);
    expect(status(w)).toBe('saved');
    expect(notice(w)).toBeNull();
  }

  expect(await copies(w)).toEqual([FILE_F]);
  expect(await idsOnDisk(w)).toEqual(['new_1', 'new_2', 'new_3']);
});

it('S-16 the user has left for the projects before the copy is written', async () => {
  const w = await overF();
  const held = w.storage.hold('writeBytes', (path: string) => path.endsWith('.bak.json'));

  add(w);
  const saving = save(w);

  await held.reached;
  expect(await copyNames(w)).toEqual([]);
  w.session.leave();
  held.release();
  await saving;
  await until(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
  w.session.dispose();
  expect(await copies(w)).toEqual([FILE_F]);
  expect(await idsOnDisk(w)).toEqual(['new_1']);
  const names = (await w.names()).sort();
  const opened = await openProject(w.storage, w.project.dir);

  expect(opened.ok).toBe(true);
  expect((await w.names()).sort()).toEqual(names);
});

describe('S-18 what writes no contracts does not touch the file of F', () => {
  const move = async (w: World) => {
    moveNode(w);
    await save(w);
  };

  it.each<[string, (w: World) => Promise<unknown>]>([
    [
      'the view is opened and left',
      async (w) => {
        await w.open().contracts.enter();
        w.open().contracts.leave();
      },
    ],
    ['a node is moved', move],
    ['the schema is renamed', (w) => w.session.rename(w.alphaId, 'Gamma')],
    [
      'an edge without contracts is reversed',
      async (w) => {
        // the button loads the contracts before it turns the edge round
        await w.open().contracts.enter();
        expect(w.open().store.getState().dispatch({ type: 'reverseEdge', id: 'e1' })).toMatchObject(
          { ok: true },
        );
        await save(w);
      },
    ],
    [
      'a node is moved after the view was opened',
      async (w) => (await w.open().contracts.enter(), move(w)),
    ],
    ['the contracts are read for an export', (w) => w.open().contracts.readForExport()],
  ])('%s', async (label, act) => {
    const w = await world({ index: {}, c: FILE_F });
    const before = (await w.names()).sort();

    await act(w);
    await until(() => expect(status(w)).toBe('saved'));
    w.session.leave();
    await until(() => expect(w.onLeave).toHaveBeenCalledTimes(1));
    expect(await disk(w)).toBe(FILE_F);
    expect((await w.names()).sort()).toEqual(before);
    const changes = w
      .calls()
      .filter((c) => /^(write|remove|rename)/.test(c.op) && c.path.includes('.contracts.'));

    expect(changes).toEqual([]);
    // the control: what was to be written has been
    const wrote = w.calls().some((c) => c.op === 'writeText');

    expect(wrote).toBe(!/left|export/.test(label));
  });
});

it('S-19 «Start over» over the file of F: one copy, and none by the write after it', async () => {
  const w = await world({ index: { e1: 1 }, c: FILE_F });

  await w.open().contracts.enter();
  expect(w.phase()).toMatchObject({ kind: 'blocked', block: { code: 'missing', path: w.cPath } });
  await w.open().contracts.startOver();
  expect(await copies(w)).toEqual([FILE_F]);
  const path = pathOf(w, (await copyNames(w))[0]!);

  expect(notice(w)).toMatchObject({ path });
  add(w);
  await save(w);
  expect(status(w)).toBe('saved');
  expect(await copies(w)).toEqual([FILE_F]);
  expect(await idsOnDisk(w)).toEqual(['new_1']);
});

it('control: the file of F is one the application reads', () => {
  expect(FILE_F).not.toBe(serializeContracts(docOf('sch_feature')));
  expect(JSON.parse(FILE_F.slice(1))).toMatchObject(docOf('sch_feature'));
});
