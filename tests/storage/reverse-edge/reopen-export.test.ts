// SSD-733 A: reversal -> Save -> the project is opened again from the REAL disk: the edge is B -> A with its ports
// and bends reversed, the contracts are in place with the responsibility at its own nodes; the Markdown export
// says "B → A" and puts each responsibility text under its own node (FR-138, FR-102…FR-107).
// Oracles are hand-computed: edge `web` (http, order -> billing, from port `right`, to port `left`, bends p1,p2,p3)
// reversed gives billing(left) -> order(right), bends p3,p2,p1; responsibility {from: X, to: Y} gives {from: Y, to: X}.
// http roles: the `from` end is the initiator, the `to` end the provider (contracts export labels, en).
// queue edge `in` (orders -> billing, forward, responsibility {to: 'billing'}) reversed: billing -> orders, backward,
// {from: 'billing'}; billing keeps its role on the queue (it reads), the text stays with billing.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SheetRenderer } from '../../../src/common/types/features/export/export-files';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import { initI18n } from '../../../src/i18n';
import { openProject } from '../../../src/storage/projects';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import { runExport } from '../../../src/features/export/export-files';
import { NodeFsAdapter } from '../node-fs-adapter';
import { ok, reverse, settle, until, world, type World } from './support';

beforeAll(() => initI18n('en'));

const BENDS = [
  { x: 110, y: 10 },
  { x: 120, y: 20 },
  { x: 130, y: 30 },
];
const X = 'Order side keeps the list';
const Y = 'Billing side answers in 1 s';
const withPorts = (s: SchemaFile): SchemaFile => ({
  ...s,
  edges: s.edges.map((e) =>
    e.id === 'web'
      ? { ...e, from: { node: 'order', port: 'right' }, to: { node: 'billing', port: 'left' } }
      : e,
  ),
  layout: { ...s.layout, edges: { ...s.layout.edges, web: { waypoints: BENDS } } },
});
const withResponsibility = (d: ContractsFile): ContractsFile => ({
  ...d,
  edges: {
    ...d.edges,
    web: d.edges.web!.map((c, i) =>
      i === 0 ? ({ ...(c as object), responsibility: { from: X, to: Y } } as typeof c) : c,
    ),
  },
});
const LABELS = { nodes: 'Nodes', edges: 'Edges', notes: 'Notes', schemas: 'Schemas', fields: {} };
const sheets: SheetRenderer = { png: async () => new Uint8Array([1]), svg: async () => '<svg/>' };

/** A fresh session over the project as it lies on disk (a new adapter: nothing is shared with the first one). */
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

  return { a, project, open: () => session.getSnapshot().session! };
}

async function exportMd(r: Awaited<ReturnType<typeof reopen>>, folder: string) {
  const written = await runExport({
    storage: r.a,
    project: r.project,
    schema: r.open().store.getState().schema,
    scope: 'currentDiagram',
    format: 'markdown',
    folder,
    labels: LABELS,
    renderer: sheets,
    readContracts: () => r.open().contracts.readForExport(),
  });

  expect(written).toHaveLength(1);

  return fs.readFile(written[0]!, 'utf8');
}

const lines = (md: string) => md.split('\n');
/** The position of each needle in the text, in order; -1 for a missing one. */
const order = (md: string, needles: string[]) => needles.map((n) => md.indexOf(n));

describe('A: reversal -> Save -> reopen -> export', () => {
  it('control before the reversal: the export says order → billing and keeps each responsibility under its node', async () => {
    const w = await world({ schema: withPorts, doc: withResponsibility });
    const md = await exportMd(await reopen(w), path.join(w.dir, '..', 'out0'));

    expect(lines(md)).toContain('- order → billing, HTTP.');
    expect(lines(md)).not.toContain('- billing → order, HTTP.');
    const at = order(md, [
      'Responsibility: order (initiator)',
      X,
      'Responsibility: billing (provider)',
      Y,
    ]);

    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((p, q) => p - q)).toEqual(at);
    expect(lines(md)).toContain('- orders → billing, Async.');
    expect(md).toContain('**Responsibility: billing (reads)**');
  });

  it('A1: the reopened project has B -> A with swapped ports, reversed bends, contracts in place and swapped responsibility', async () => {
    const w = await world({ schema: withPorts, doc: withResponsibility });

    reverse(w, 'web');
    reverse(w, 'in');
    await w.open().persistence.save();
    expect(w.open().store.getState().isDirty).toBe(false);
    const r = await reopen(w);
    const schema = r.open().store.getState().schema;
    const web = schema.edges.find((e) => e.id === 'web')!;

    expect({ from: web.from, to: web.to, count: web.contractCount }).toEqual({
      from: { node: 'billing', port: 'left' },
      to: { node: 'order', port: 'right' },
      count: 2,
    });
    expect(schema.layout.edges.web!.waypoints).toEqual([...BENDS].reverse());
    const inEdge = schema.edges.find((e) => e.id === 'in')!;

    expect(`${inEdge.from.node}>${inEdge.to.node}`).toBe('billing>orders');
    await r.open().contracts.enter();
    const phase = r.open().store.getState().contracts;

    expect(phase.kind).toBe('ready');

    if (phase.kind !== 'ready') {
      return;
    }

    const [h1, h2] = phase.doc.edges.web! as { id: string; responsibility?: unknown }[];

    expect({ ids: [h1!.id, h2!.id], resp: h1!.responsibility }).toEqual({
      ids: ['h1', 'h2'],
      resp: { from: Y, to: X },
    });
    const msg = phase.doc.edges.in![0] as { direction: string; responsibility: unknown };

    expect({ dir: msg.direction, resp: msg.responsibility }).toEqual({
      dir: 'backward',
      resp: { from: 'billing' },
    });
  });

  it('A2: the Markdown export of the reopened project says billing → order and keeps each responsibility under its own node', async () => {
    const w = await world({ schema: withPorts, doc: withResponsibility });

    reverse(w, 'web');
    reverse(w, 'in');
    await w.open().persistence.save();
    const md = await exportMd(await reopen(w), path.join(w.dir, '..', 'out1'));

    expect(lines(md)).toContain('- billing → order, HTTP.');
    expect(lines(md)).not.toContain('- order → billing, HTTP.');
    expect(lines(md)).toContain('### billing → order, HTTP.');
    // billing is now the initiator and its own text follows it; order is the provider with its own text
    const at = order(md, [
      'Responsibility: billing (initiator)',
      Y,
      'Responsibility: order (provider)',
      X,
    ]);

    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((p, q) => p - q)).toEqual(at);
    expect(md).not.toContain('Responsibility: billing (provider)');
    expect(md).not.toContain('Responsibility: order (initiator)');
    // the queue edge `in`: billing -> orders now, billing keeps its role on the queue (it reads) and its text
    expect(lines(md)).toContain('- billing → orders, Async.');
    expect(lines(md)).not.toContain('- orders → billing, Async.');
    expect(md).toContain('**Responsibility: billing (reads)**');
    expect(md).not.toContain('Responsibility: billing (publishes)');
  });
});
