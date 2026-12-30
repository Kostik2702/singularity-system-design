// SSD-752 (DEFECT_CATALOG №5, prototype keys) for the reversal of a link on the REAL disk through the session.
// Facts of the model (src/model/ids.ts, SSD-190): ids `__proto__`, `constructor`, `prototype` are RESERVED — a file
// holding one is refused on load (corrupt, reserved_id) and a command with one is refused. Other Object.prototype
// names (`toString`, `valueOf`, `hasOwnProperty`, `__defineGetter__`) are ordinary ids.
// Oracles are hand-computed (FR-138): edge X (orders -> billing, forward) reversed gives S: from.node 'billing',
// C: X[0].direction 'backward'; the pair agrees when both or neither flipped (С-27).
import { promises as fs } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { openProject } from '@/storage/projects';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { bytes, flags, half, ok, settle, until, createWorld, type World } from './support';

const PLAIN = ['toString', 'valueOf', 'hasOwnProperty', '__defineGetter__'];
const RESERVED = ['__proto__', 'constructor', 'prototype'];

/** Edge `src` (default `in`) becomes `edge`; with `node` also the queue node `orders` becomes `node` (and the channel of C). */
function createRenaming(edge: string, node?: string, src = 'in') {
  return {
    schema: (schema: SchemaFile): SchemaFile => {
      const renamedNode = (key: string) => (node && key === 'orders' ? node : key);
      const edgeName = (key: string) => (key === src ? edge : key);

      return {
        ...schema,
        nodes: schema.nodes.map((x) => ({ ...x, id: renamedNode(x.id) })),
        edges: schema.edges.map((x) => ({
          ...x,
          id: edgeName(x.id),
          from: { ...x.from, node: renamedNode(x.from.node) },
          to: { ...x.to, node: renamedNode(x.to.node) },
        })),
        layout: {
          ...schema.layout,
          nodes: Object.fromEntries(
            Object.entries(schema.layout.nodes).map(([nodeId, value]) => [
              renamedNode(nodeId),
              value,
            ]),
          ),
          edges: Object.fromEntries(
            Object.entries(schema.layout.edges).map(([edgeId, value]) => [edgeName(edgeId), value]),
          ),
        },
      };
    },
    doc: (doc: ContractsFile): ContractsFile => ({
      ...doc,
      edges: Object.fromEntries(
        Object.entries(doc.edges).map(([edgeId, contracts]) => [
          edgeId === src ? edge : edgeId,
          edgeId === src && node
            ? contracts.map(
                (contract) => ({ ...(contract as object), channel: node }) as typeof contract,
              )
            : contracts,
        ]),
      ),
    }),
  };
}

const PROTO_NAMES = Object.getOwnPropertyNames(Object.prototype).sort();

function protoIntact() {
  expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(PROTO_NAMES);
  expect(({} as Record<string, unknown>).direction).toBeUndefined();
  expect(({} as Record<string, unknown>).waypoints).toBeUndefined();
  expect(Object.getPrototypeOf({})).toBe(Object.prototype);
}

async function disk(world: World, edge: string, node = 'orders') {
  const schema = JSON.parse(await fs.readFile(world.sAbs, 'utf8')) as SchemaFile;
  const doc = JSON.parse(await fs.readFile(world.cAbs, 'utf8')) as ContractsFile;

  expect(Object.hasOwn(doc.edges, edge)).toBe(true);
  const from = schema.edges.find((schemaEdge) => schemaEdge.id === edge)!.from.node;
  const dir = (doc.edges[edge]![0] as { direction: string }).direction;

  return { from, dir, agree: (from === node) === (dir === 'forward') };
}

function reverseId(world: World, id: string) {
  return world.open().store.getState().dispatch({ type: 'reverseEdge', id });
}

function save(world: World) {
  return world.open().persistence.save();
}

async function reopen(world: World) {
  const adapter = new NodeFsAdapter();
  const project = ok(await openProject(adapter, world.dir));
  const session = createProjectSession({
    storage: adapter,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: vi.fn(),
  });

  session.start();
  await settle();
  await until(() => expect(session.getSnapshot().session?.schemaId).toBe(world.id));
  const open = session.getSnapshot().session!;

  await open.contracts.enter();

  return open;
}

const CASES: [string, string, string | undefined][] = [
  ...PLAIN.map((id): [string, string, string | undefined] => [`edge ${id}`, id, undefined]),
  ['edge valueOf + node toString', 'valueOf', 'toString'],
  ['edge toString + node hasOwnProperty', 'toString', 'hasOwnProperty'],
];

describe('№5: link ids named like Object.prototype members (not reserved) survive the reversal on the real disk', () => {
  for (const [label, edge, node] of CASES) {
    const renamed = createRenaming(edge, node);
    const nodeId = node ?? 'orders';

    it(`${label}: reverse, Save, reopen — direction reversed, contracts in place, prototype clean`, async () => {
      const world = await createWorld({ schema: renamed.schema, doc: renamed.doc });

      expect(await disk(world, edge, nodeId)).toEqual({
        from: nodeId,
        dir: 'forward',
        agree: true,
      });
      expect(reverseId(world, edge)).toEqual({ ok: true });
      await save(world);
      expect(flags(world)).toMatchObject({
        hasUnsavedLink: false,
        hasHalfSavedLink: false,
      });
      expect(await disk(world, edge, nodeId)).toEqual({
        from: 'billing',
        dir: 'backward',
        agree: true,
      });
      const re = await reopen(world);
      const st = re.store.getState();

      expect(st.schema.edges.find((schemaEdge) => schemaEdge.id === edge)!.from.node).toBe(
        'billing',
      );
      expect(st.contracts.kind).toBe('ready');

      if (st.contracts.kind === 'ready') {
        expect(Object.hasOwn(st.contracts.doc.edges, edge)).toBe(true);
        expect((st.contracts.doc.edges[edge]![0] as { direction: string }).direction).toBe(
          'backward',
        );
        // Neighbours of the same file keep their contracts.
        expect(st.contracts.doc.edges.out).toHaveLength(1);
        expect(st.contracts.doc.edges.web).toHaveLength(2);
      }

      protoIntact();
    });

    it(`${label}: C written, S refused -> half flag set, discard not offered; Save again clears it, pair agrees`, async () => {
      const world = await createWorld({ schema: renamed.schema, doc: renamed.doc });

      expect(reverseId(world, edge)).toEqual({ ok: true });
      world.a.failWrite = (path) => path === world.sAbs;
      await save(world);
      expect(half(world)).toBe(true);
      expect(await disk(world, edge, nodeId)).toEqual({
        from: nodeId,
        dir: 'backward',
        agree: false,
      });
      world.a.failWrite = null;
      await save(world);
      expect(half(world)).toBe(false);
      expect(flags(world).hasUnsavedLink).toBe(false);
      expect(await disk(world, edge, nodeId)).toEqual({
        from: 'billing',
        dir: 'backward',
        agree: true,
      });
      protoIntact();
    });
  }

  // The edge has NO entry in C and none in the layout: a plain lookup by id would find Object.prototype's member.
  for (const id of PLAIN) {
    it(`edge ${id} WITHOUT contracts and layout: reversed, saved, reopened; no key appears in C or in the layout, prototype clean`, async () => {
      const renamed = createRenaming(id, undefined, 'plain');
      const world = await createWorld({ schema: renamed.schema, doc: renamed.doc });
      const c0 = JSON.parse(await fs.readFile(world.cAbs, 'utf8')) as ContractsFile;

      expect(Object.hasOwn(c0.edges, id)).toBe(false);
      expect(reverseId(world, id)).toEqual({ ok: true });
      await save(world);
      expect(flags(world)).toMatchObject({
        hasUnsavedLink: false,
        hasHalfSavedLink: false,
      });
      const schema = JSON.parse(await fs.readFile(world.sAbs, 'utf8')) as SchemaFile;
      const doc = JSON.parse(await fs.readFile(world.cAbs, 'utf8')) as ContractsFile;

      expect(schema.edges.find((schemaEdge) => schemaEdge.id === id)).toMatchObject({
        from: { node: 'billing' },
        to: { node: 'order' },
      });
      expect(Object.hasOwn(doc.edges, id)).toBe(false);
      expect(Object.hasOwn(schema.layout.edges, id)).toBe(false);
      expect(Object.keys(doc.edges).sort()).toEqual(Object.keys(c0.edges).sort());
      const re = await reopen(world);

      expect(
        re.store.getState().schema.edges.find((schemaEdge) => schemaEdge.id === id)!.from.node,
      ).toBe('billing');
      protoIntact();
    });
  }

  it('control: the same flow with an ordinary id `in` flips the pair (the cases above can fail)', async () => {
    const world = await createWorld();

    expect(reverseId(world, 'in')).toEqual({ ok: true });
    await save(world);
    const doc = JSON.parse(await fs.readFile(world.cAbs, 'utf8')) as ContractsFile;

    expect((doc.edges.in![0] as { direction: string }).direction).toBe('backward');
  });
});

describe('№5: reserved ids are refused — a command with one changes nothing, a file with one is not opened', () => {
  for (const id of RESERVED) {
    it(`reverseEdge "${id}" on an open session: refused, S and C bytes and flags unchanged, prototype clean`, async () => {
      const world = await createWorld();
      const b0 = await bytes(world);
      const f0 = flags(world);
      const res = reverseId(world, id);

      expect(res.ok).toBe(false);
      expect(flags(world)).toEqual(f0);
      await save(world);
      expect(await bytes(world)).toEqual(b0);
      protoIntact();
    });
  }

  const openOver = async (world: World) => {
    const adapter = new NodeFsAdapter();
    const session = createProjectSession({
      storage: adapter,
      initial: ok(await openProject(adapter, world.dir)),
      isAutosaveOn: () => false,
      onLeave: vi.fn(),
    });

    session.start();
    await settle();
    await until(() => expect(session.getSnapshot().isLoading).toBe(false));
    await settle();

    return session.getSnapshot();
  };

  it('control: the same overwrite with an ordinary id opens (the refusal below is the id, not the overwrite)', async () => {
    const world = await createWorld({ enter: false });
    const text = (await fs.readFile(world.sAbs, 'utf8')).replace('"in"', '"in_x"');

    expect(text).not.toBe(await fs.readFile(world.sAbs, 'utf8'));
    await fs.writeFile(world.sAbs, text);
    expect((await openOver(world)).session?.schemaId).toBe(world.id);
  });

  for (const id of RESERVED) {
    it(`a schema file with an edge "${id}" is refused on open (no session, a notice), and the file stays byte for byte`, async () => {
      const world = await createWorld({ enter: false });
      const raw = await fs.readFile(world.sAbs, 'utf8');
      const bad = raw.replace('"in"', JSON.stringify(id));

      expect(bad).not.toBe(raw);
      await fs.writeFile(world.sAbs, bad);
      const c0 = await fs.readFile(world.cAbs, 'utf8');
      const st = await openOver(world);

      expect(st.session).toBeNull();
      expect(st.notice).not.toBeNull();
      expect(await fs.readFile(world.sAbs, 'utf8')).toBe(bad);
      expect(await fs.readFile(world.cAbs, 'utf8')).toBe(c0);
      protoIntact();
    });
  }
});
