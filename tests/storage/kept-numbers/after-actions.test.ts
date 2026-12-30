// @vitest-environment node
// Numbers the app does not understand stay in a schema file and `project.json` through edits, renames and reopening.
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createSchema, deleteSchema, openProject } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { DANGEROUS, pretty, type Doc, PLACES, docOf } from './documents';
import { AT, openWorld, type World, renameNodeC, renamedNodeC } from './world';

describe('an edit of a neighbour node changes nothing else in the file', () => {
  it.each(PLACES)('%s', async (place) => {
    const world = await openWorld((id) => pretty(docOf(id, [place])));

    for (const literal of DANGEROUS) {
      expect(world.text).toMatch(new RegExp(`[ ]${literal.replace('.', '\\.')}[,\n]`));
    }

    renameNodeC(world, 'C2');
    await world.save();
    expect(await world.disk()).toBe(renamedNodeC(world.text, 'C2'));
    await world.expectManifest(world.firstEntry, world.secondEntry);
  });
});

describe('an action with the same element, a save and another opening', () => {
  const contract = { id: 'k', form: 'http', method: 'GET', path: '/x' };
  const tech = (world: World, value: string) =>
    world.do({
      type: 'updateNode',
      id: 'a',
      patch: { props: { ...world.store().schema.nodes[0]!.props, tech: value } },
    });
  const CASES: [string, (world: World) => unknown, ((doc: Doc) => void)?][] = [
    [
      'tech',
      (world) => tech(world, 'Rust'),
      (draft) => {
        draft.nodes[0]!.props!['tech'] = 'Rust';
      },
    ],
    [
      'name and description',
      (world) => world.do({ type: 'updateNode', id: 'a', patch: { name: 'A2', description: 'd' } }),
      (draft) => {
        const { id, type, props, ext: unknownKey } = draft.nodes[0]!;

        draft.nodes[0] = { id, type, name: 'A2', description: 'd', props: props!, ext: unknownKey };
      },
    ],
    [
      'the type of the node',
      (world) => world.do({ type: 'updateNode', id: 'a', patch: { type: 'database' } }),
      (draft) => {
        draft.nodes[0]!.type = 'database';
      },
    ],
    [
      'the type of the edge',
      (world) => world.do({ type: 'updateEdge', id: 'e', patch: { type: 'grpc' } }),
      (draft) => {
        draft.edges[0]!['type'] = 'grpc';
      },
    ],
    [
      'a note, the edge goes, undo',
      (world) => {
        world.do({ type: 'updateNode', id: 'a', patch: { type: 'note' } });
        expect(world.store().schema.edges).toHaveLength(0);
        world.store().undo();
      },
    ],
    [
      'a move',
      (world) => world.do({ type: 'moveNodes', moves: [{ id: 'a', x: 7, y: 9 }] }),
      (draft) => {
        Object.assign(draft.layout.nodes['a']!, { x: 7, y: 9 });
      },
    ],
    [
      'the edge reversed',
      async (world) => {
        await world.snapshot().session!.contracts.enter();
        world.store().dispatch({ type: 'reverseEdge', id: 'e' });
      },
      (draft) => {
        const edge = draft.edges[0]!;

        [edge['from'], edge['to']] = [edge['to'], edge['from']];
      },
    ],
    [
      'removed with its edge, undo',
      (world) => {
        world.do({ type: 'removeSelection', nodes: ['a'], edges: ['e'] });
        world.store().undo();
      },
    ],
    [
      'tech, undo, redo',
      (world) => {
        tech(world, 'Zig');
        world.store().undo();
        world.store().redo();
      },
      (draft) => {
        draft.nodes[0]!.props!['tech'] = 'Zig';
      },
    ],
    [
      'a contract of the edge',
      async (world) => {
        await world.snapshot().session!.contracts.enter();
        world.do({ type: 'addContract', edgeId: 'e', contract: contract as unknown as Contract });
      },
      (draft) => {
        const { ext: unknownKey, ...rest } = draft.edges[0]!;

        draft.edges[0] = { ...rest, contractCount: 1, ext: unknownKey };
      },
    ],
  ];

  it.each(CASES)('%s', async (_name, act, edit) => {
    const world = await openWorld();
    const doc = docOf(world.firstEntry.id);

    edit?.(doc);
    await act(world);
    renameNodeC(world, 'C2'); // An undone action alone leaves nothing to save
    await world.save();
    expect(await world.disk()).toBe(renamedNodeC(pretty(doc), 'C2'));
    await world.reopen();
    renameNodeC(world, 'C3');
    await world.save();
    expect(await world.disk()).toBe(renamedNodeC(pretty(doc), 'C3'));
    await world.expectManifest(world.firstEntry, world.secondEntry);
  });
});

describe('a rename of the schema keeps its numbers', () => {
  const crlf = (id: string) => `\uFEFF${pretty(docOf(id)).replaceAll('\n', '\r\n')}`;

  it.each([
    ['not open, another one is', undefined, true],
    ['open and not changed', undefined, false],
    ['not open, the file has a BOM and CRLF', crlf, true],
  ])('%s', async (_name, textOf, isClosed) => {
    const world = await openWorld(textOf);

    if (isClosed) {
      await world.reopen(world.secondEntry.id);
    }

    expect((await world.session().rename(world.firstEntry.id, 'Renamed')).ok).toBe(true);
    expect(await world.disk()).toBe(pretty(docOf(world.firstEntry.id, PLACES, 'Renamed')));
    await world.expectManifest({ ...world.firstEntry, name: 'Renamed' }, world.secondEntry);
  });
});

it('edits of a schema removed in another window are saved with its numbers', async () => {
  const world = await openWorld();
  let other = unwrap(
    await deleteSchema(
      { adapter: world.storage, project: await world.open() },
      world.firstEntry.id,
    ),
  );

  other = unwrap(await createSchema({ adapter: world.storage, project: other }, 'Alpha')).project;
  const taken = other.manifest.schemas.at(-1)!;

  expect(taken.file).toBe(world.firstEntry.file); // The new schema has the same file
  const theirs = await world.disk();

  renameNodeC(world, 'C2');
  await world.save();
  const list = unwrap(await openProject(world.storage, world.dir)).manifest.schemas;
  const mine = list.find((entry) => entry.id === world.firstEntry.id)!;

  expect(mine.file).not.toBe(world.firstEntry.file);
  expect(await world.disk(world.storage.join(world.dir, mine.file))).toBe(
    renamedNodeC(world.text, 'C2'),
  );
  expect(await world.disk()).toBe(theirs);
  const { id, file, name } = taken;

  await world.expectManifest(
    world.secondEntry,
    { id, file, name, updatedAt: AT },
    { ...world.firstEntry, file: mine.file },
  );
});
