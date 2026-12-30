// @vitest-environment node
// SSD-798, stage B (tester), on a real disk: another branch is checked out under the open window and the first one again.
// The other program works through `fs`, and what is left is read through `fs` too.
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import {
  SCHEMA_X,
  SCHEMA_Z,
  contractsOf,
  makeWorld,
  schemaOf,
  toJsonText,
} from '@tests/storage/stale-project/support';
import { until } from './stage';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true });
  }
});
const OF_X = ['project.json', 'schemas/x.json', 'schemas/x.contracts.json'];

async function openOnDisk() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ssd-798b-')));

  roots.push(root);
  const world = await makeWorld(new NodeFsAdapter(), root, [SCHEMA_X, SCHEMA_Z]);
  const schema = schemaOf(SCHEMA_X.id, SCHEMA_X.name) as unknown as { edges: object[] };

  await world.put(
    SCHEMA_X.file,
    toJsonText({ ...schema, edges: schema.edges.map((edge) => ({ ...edge, contractCount: 1 })) }),
  );
  const doc = contractsOf(SCHEMA_X.id) as unknown as { edges: { e_1: object[] } };

  doc.edges.e_1 = doc.edges.e_1.map((contract) => ({ ...contract, responsibility: { from: 'A' } }));
  await world.put('schemas/x.contracts.json', toJsonText(doc));
  const at = (relativePath: string) => path.join(world.dir, relativePath);
  const start = async () => {
    const { storage, project } = await world.open();
    const session = createProjectSession({
      storage,
      initial: project,
      isAutosaveOn: () => false,
      onLeave: vi.fn(),
    });

    session.start();
    await until(() => expect(session.getSnapshot().session).not.toBeNull());
    const open = () => session.getSnapshot().session!;

    await open().contracts.enter();
    expect(open().store.getState().contracts.kind).toBe('ready');

    return {
      session,
      open,
      dispatch: (command: unknown) =>
        expect(
          open()
            .store.getState()
            .dispatch(command as never),
        ).toMatchObject({ ok: true }),
    };
  };

  const branch = new Map<string, Buffer>();

  return {
    w: world,
    at,
    start,
    /** The branch without X, as `git checkout` leaves it; what X had is kept by the other program. */
    async without() {
      for (const relativePath of OF_X) {
        branch.set(relativePath, await fs.readFile(at(relativePath)));
      }

      const raw = JSON.parse(branch.get('project.json')!.toString()) as {
        schemas: { id: string }[];
      };

      raw.schemas = raw.schemas.filter((sheet) => sheet.id !== SCHEMA_X.id);
      await fs.writeFile(at('project.json'), toJsonText(raw));

      for (const relativePath of OF_X.slice(1)) {
        await fs.unlink(at(relativePath));
      }
    },
    async back() {
      for (const [relativePath, bytes] of branch) {
        await fs.writeFile(at(relativePath), bytes);
      }
    },
    json: async (relativePath: string) =>
      JSON.parse(await fs.readFile(at(relativePath), 'utf8')) as never,
    names: async () => (await fs.readdir(at('schemas'))).sort(),
  };
}

const EDITS: Record<string, object> = {
  'a field': {
    type: 'setContractValue',
    edgeId: 'e_1',
    contractId: 'c_1',
    path: ['title'],
    value: 'work',
  },
  'a reversal': { type: 'reverseEdge', id: 'e_1' },
  'the sheet': { type: 'moveNodes', moves: [{ id: 'n_1', x: 40, y: 7 }] },
};

describe('a branch without X and back, on a real disk', () => {
  it.each(Object.keys(EDITS))(
    '%s: saved in the branch without X, both files lie there',
    async (what) => {
      const opened = await openOnDisk();
      const stage = await opened.start();

      await opened.without();
      stage.dispatch(EDITS[what]);
      await stage.open().persistence.save();
      expect(stage.open().persistence.status).toBe('saved');
      expect(await opened.names()).toEqual([
        'x.contracts.json',
        'x.json',
        'z.contracts.json',
        'z.json',
      ]);
      const again = await opened.start();
      const state = again.open().store.getState();
      const now = stage.open().store.getState();
      const doc = await opened.json('schemas/x.contracts.json');

      expect(now.contracts).toMatchObject({ kind: 'ready', doc });
      const schema: { edges: { from: object }[]; layout: object } = await opened.json(
        SCHEMA_X.file,
      );

      expect(schema.edges[0]!.from).toEqual(now.schema.edges[0]!.from);
      expect(schema.layout).toMatchObject({ nodes: { n_1: now.schema.layout.nodes.n_1 } });
      expect(state.contracts.kind).toBe('ready');
    },
  );

  it.each(Object.keys(EDITS))(
    '%s: X went and came back between two saves: the second edit is there after a reopening',
    async (what) => {
      const opened = await openOnDisk();
      const stage = await opened.start();

      stage.dispatch({ type: 'moveNodes', moves: [{ id: 'n_2', x: 555, y: 7 }] });
      await stage.open().persistence.save();
      await opened.without();
      await opened.back();
      stage.dispatch(EDITS[what]);
      await stage.open().persistence.save();
      expect(stage.open().persistence.status).toBe('saved');
      expect(await opened.names()).toEqual([
        'x.contracts.json',
        'x.json',
        'z.contracts.json',
        'z.json',
      ]);
      const again = await opened.start();

      expect(again.open().schemaId).toBe(SCHEMA_X.id);
      const [was, is] = [stage, again].map((disk) => disk.open().store.getState());

      expect(is!.contracts).toEqual(was!.contracts);
      expect(is!.schema.layout.nodes).toEqual(was!.schema.layout.nodes);
      expect(is!.schema.layout.nodes.n_2).toMatchObject({ x: 555 });
      expect(is!.schema.edges[0]!.from).toEqual(was!.schema.edges[0]!.from);
      expect(is!.schema.edges[0]!.from).toEqual({ node: what === 'a reversal' ? 'n_2' : 'n_1' });
    },
  );
});
