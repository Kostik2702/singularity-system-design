// SSD-752 (DEFECT_CATALOG №5, prototype keys) for the reversal of a link on the REAL disk through the session.
// Facts of the model (src/model/ids.ts, SSD-190): ids `__proto__`, `constructor`, `prototype` are RESERVED — a file
// holding one is refused on load (corrupt, reserved_id) and a command with one is refused. Other Object.prototype
// names (`toString`, `valueOf`, `hasOwnProperty`, `__defineGetter__`) are ordinary ids.
// Oracles are hand-computed (FR-138): edge X (orders -> billing, forward) reversed gives S: from.node 'billing',
// C: X[0].direction 'backward'; the pair agrees when both or neither flipped (С-27).
import { promises as fs } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import { openProject } from '../../../src/storage/projects';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import { NodeFsAdapter } from '../node-fs-adapter';
import { bytes, flags, half, ok, settle, until, world, type World } from './support';

const PLAIN = ['toString', 'valueOf', 'hasOwnProperty', '__defineGetter__'];
const RESERVED = ['__proto__', 'constructor', 'prototype'];

/** Edge `src` (default `in`) becomes `edge`; with `node` also the queue node `orders` becomes `node` (and the channel of C). */
const renamed = (edge: string, node?: string, src = 'in') => ({
  schema: (s: SchemaFile): SchemaFile => {
    const n = (k: string) => (node && k === 'orders' ? node : k);
    const e = (k: string) => (k === src ? edge : k);

    return {
      ...s,
      nodes: s.nodes.map((x) => ({ ...x, id: n(x.id) })),
      edges: s.edges.map((x) => ({
        ...x,
        id: e(x.id),
        from: { ...x.from, node: n(x.from.node) },
        to: { ...x.to, node: n(x.to.node) },
      })),
      layout: {
        ...s.layout,
        nodes: Object.fromEntries(Object.entries(s.layout.nodes).map(([k, v]) => [n(k), v])),
        edges: Object.fromEntries(Object.entries(s.layout.edges).map(([k, v]) => [e(k), v])),
      },
    };
  },
  doc: (d: ContractsFile): ContractsFile => ({
    ...d,
    edges: Object.fromEntries(
      Object.entries(d.edges).map(([k, v]) => [
        k === src ? edge : k,
        k === src && node ? v.map((c) => ({ ...(c as object), channel: node }) as typeof c) : v,
      ]),
    ),
  }),
});

const PROTO_NAMES = Object.getOwnPropertyNames(Object.prototype).sort();
const protoIntact = () => {
  expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(PROTO_NAMES);
  expect(({} as Record<string, unknown>).direction).toBeUndefined();
  expect(({} as Record<string, unknown>).waypoints).toBeUndefined();
  expect(Object.getPrototypeOf({})).toBe(Object.prototype);
};

async function disk(w: World, edge: string, node = 'orders') {
  const s = JSON.parse(await fs.readFile(w.sAbs, 'utf8')) as SchemaFile;
  const c = JSON.parse(await fs.readFile(w.cAbs, 'utf8')) as ContractsFile;

  expect(Object.hasOwn(c.edges, edge)).toBe(true);
  const from = s.edges.find((e) => e.id === edge)!.from.node;
  const dir = (c.edges[edge]![0] as { direction: string }).direction;

  return { from, dir, agree: (from === node) === (dir === 'forward') };
}

const reverseId = (w: World, id: string) =>
  w.open().store.getState().dispatch({ type: 'reverseEdge', id });
const save = (w: World) => w.open().persistence.save();

async function reopen(w: World) {
  const a = new NodeFsAdapter();
  const project = ok(await openProject(a, w.dir));
  const session = createProjectSession({
    storage: a,
    initial: project,
    getAutosave: () => false,
    onLeave: vi.fn(),
  });

  session.start();
  await settle();
  await until(() => expect(session.getSnapshot().session?.schemaId).toBe(w.id));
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
    const r = renamed(edge, node);
    const nodeId = node ?? 'orders';

    it(`${label}: reverse, Save, reopen — direction reversed, contracts in place, prototype clean`, async () => {
      const w = await world({ schema: r.schema, doc: r.doc });

      expect(await disk(w, edge, nodeId)).toEqual({
        from: nodeId,
        dir: 'forward',
        agree: true,
      });
      expect(reverseId(w, edge)).toEqual({ ok: true });
      await save(w);
      expect(flags(w)).toMatchObject({
        linkedUnsaved: false,
        linkedHalfSaved: false,
      });
      expect(await disk(w, edge, nodeId)).toEqual({
        from: 'billing',
        dir: 'backward',
        agree: true,
      });
      const re = await reopen(w);
      const st = re.store.getState();

      expect(st.schema.edges.find((e) => e.id === edge)!.from.node).toBe('billing');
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
      const w = await world({ schema: r.schema, doc: r.doc });

      expect(reverseId(w, edge)).toEqual({ ok: true });
      w.a.failWrite = (p) => p === w.sAbs;
      await save(w);
      expect(half(w)).toBe(true);
      expect(await disk(w, edge, nodeId)).toEqual({
        from: nodeId,
        dir: 'backward',
        agree: false,
      });
      w.a.failWrite = null;
      await save(w);
      expect(half(w)).toBe(false);
      expect(flags(w).linkedUnsaved).toBe(false);
      expect(await disk(w, edge, nodeId)).toEqual({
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
      const r = renamed(id, undefined, 'plain');
      const w = await world({ schema: r.schema, doc: r.doc });
      const c0 = JSON.parse(await fs.readFile(w.cAbs, 'utf8')) as ContractsFile;

      expect(Object.hasOwn(c0.edges, id)).toBe(false);
      expect(reverseId(w, id)).toEqual({ ok: true });
      await save(w);
      expect(flags(w)).toMatchObject({
        linkedUnsaved: false,
        linkedHalfSaved: false,
      });
      const s = JSON.parse(await fs.readFile(w.sAbs, 'utf8')) as SchemaFile;
      const c = JSON.parse(await fs.readFile(w.cAbs, 'utf8')) as ContractsFile;

      expect(s.edges.find((e) => e.id === id)).toMatchObject({
        from: { node: 'billing' },
        to: { node: 'order' },
      });
      expect(Object.hasOwn(c.edges, id)).toBe(false);
      expect(Object.hasOwn(s.layout.edges, id)).toBe(false);
      expect(Object.keys(c.edges).sort()).toEqual(Object.keys(c0.edges).sort());
      const re = await reopen(w);

      expect(re.store.getState().schema.edges.find((e) => e.id === id)!.from.node).toBe('billing');
      protoIntact();
    });
  }

  it('control: the same flow with an ordinary id `in` flips the pair (the cases above can fail)', async () => {
    const w = await world();

    expect(reverseId(w, 'in')).toEqual({ ok: true });
    await save(w);
    const c = JSON.parse(await fs.readFile(w.cAbs, 'utf8')) as ContractsFile;

    expect((c.edges.in![0] as { direction: string }).direction).toBe('backward');
  });
});

describe('№5: reserved ids are refused — a command with one changes nothing, a file with one is not opened', () => {
  for (const id of RESERVED) {
    it(`reverseEdge "${id}" on an open session: refused, S and C bytes and flags unchanged, prototype clean`, async () => {
      const w = await world();
      const b0 = await bytes(w);
      const f0 = flags(w);
      const res = reverseId(w, id);

      expect(res.ok).toBe(false);
      expect(flags(w)).toEqual(f0);
      await save(w);
      expect(await bytes(w)).toEqual(b0);
      protoIntact();
    });
  }

  const openOver = async (w: World) => {
    const a = new NodeFsAdapter();
    const session = createProjectSession({
      storage: a,
      initial: ok(await openProject(a, w.dir)),
      getAutosave: () => false,
      onLeave: vi.fn(),
    });

    session.start();
    await settle();
    await until(() => expect(session.getSnapshot().loading).toBe(false));
    await settle();

    return session.getSnapshot();
  };

  it('control: the same overwrite with an ordinary id opens (the refusal below is the id, not the overwrite)', async () => {
    const w = await world({ enter: false });
    const text = (await fs.readFile(w.sAbs, 'utf8')).replace('"in"', '"in_x"');

    expect(text).not.toBe(await fs.readFile(w.sAbs, 'utf8'));
    await fs.writeFile(w.sAbs, text);
    expect((await openOver(w)).session?.schemaId).toBe(w.id);
  });

  for (const id of RESERVED) {
    it(`a schema file with an edge "${id}" is refused on open (no session, a notice), and the file stays byte for byte`, async () => {
      const w = await world({ enter: false });
      const raw = await fs.readFile(w.sAbs, 'utf8');
      const bad = raw.replace('"in"', JSON.stringify(id));

      expect(bad).not.toBe(raw);
      await fs.writeFile(w.sAbs, bad);
      const c0 = await fs.readFile(w.cAbs, 'utf8');
      const st = await openOver(w);

      expect(st.session).toBeNull();
      expect(st.notice).not.toBeNull();
      expect(await fs.readFile(w.sAbs, 'utf8')).toBe(bad);
      expect(await fs.readFile(w.cAbs, 'utf8')).toBe(c0);
      protoIntact();
    });
  }
});
