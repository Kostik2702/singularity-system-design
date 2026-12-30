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
import type { SheetRenderer } from '@/common/types/features/export/export-files';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { initI18n } from '@/i18n';
import { openProject } from '@/storage/projects';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { runExport } from '@/features/export/export-files';
import { NodeFsAdapter } from '@tests/storage/node-fs-adapter';
import { ok, reverse, settle, until, createWorld, type World } from './support';

beforeAll(() => initI18n('en'));

const BENDS = [
  { x: 110, y: 10 },
  { x: 120, y: 20 },
  { x: 130, y: 30 },
];
const NAME_X = 'Order side keeps the list';
const NAME_Y = 'Billing side answers in 1 s';

function withPorts(schema: SchemaFile): SchemaFile {
  return {
    ...schema,
    edges: schema.edges.map((edge) =>
      edge.id === 'web'
        ? { ...edge, from: { node: 'order', port: 'right' }, to: { node: 'billing', port: 'left' } }
        : edge,
    ),
    layout: { ...schema.layout, edges: { ...schema.layout.edges, web: { waypoints: BENDS } } },
  };
}

function withResponsibility(doc: ContractsFile): ContractsFile {
  return {
    ...doc,
    edges: {
      ...doc.edges,
      web: doc.edges.web!.map((contract, i) => {
        if (i === 0) {
          return {
            ...(contract as object),
            responsibility: { from: NAME_X, to: NAME_Y },
          } as typeof contract;
        }

        return contract;
      }),
    },
  };
}

const LABELS = { nodes: 'Nodes', edges: 'Edges', notes: 'Notes', schemas: 'Schemas', fields: {} };
const sheets: SheetRenderer = { png: async () => new Uint8Array([1]), svg: async () => '<svg/>' };

/** A fresh session over the project as it lies on disk (a new adapter: nothing is shared with the first one). */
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

  return { adapter, project, open: () => session.getSnapshot().session! };
}

async function exportMarkdown(reopened: Awaited<ReturnType<typeof reopen>>, folder: string) {
  const written = await runExport({
    storage: reopened.adapter,
    project: reopened.project,
    schema: reopened.open().store.getState().schema,
    scope: 'currentDiagram',
    format: 'markdown',
    folder,
    labels: LABELS,
    renderer: sheets,
    readContracts: () => reopened.open().contracts.readForExport(),
  });

  expect(written).toHaveLength(1);

  return fs.readFile(written[0]!, 'utf8');
}

function lines(markdown: string) {
  return markdown.split('\n');
}

/** The position of each needle in the text, in order; -1 for a missing one. */
function order(markdown: string, needles: string[]) {
  return needles.map((needle) => markdown.indexOf(needle));
}

describe('A: reversal -> Save -> reopen -> export', () => {
  it('control before the reversal: the export says order → billing and keeps each responsibility under its node', async () => {
    const world = await createWorld({ schema: withPorts, doc: withResponsibility });
    const markdown = await exportMarkdown(await reopen(world), path.join(world.dir, '..', 'out0'));

    expect(lines(markdown)).toContain('- order → billing, HTTP.');
    expect(lines(markdown)).not.toContain('- billing → order, HTTP.');
    const at = order(markdown, [
      'Responsibility: order (initiator)',
      NAME_X,
      'Responsibility: billing (provider)',
      NAME_Y,
    ]);

    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((left, right) => left - right)).toEqual(at);
    expect(lines(markdown)).toContain('- orders → billing, Async.');
    expect(markdown).toContain('**Responsibility: billing (reads)**');
  });

  it('A1: the reopened project has B -> A with swapped ports, reversed bends, contracts in place and swapped responsibility', async () => {
    const world = await createWorld({ schema: withPorts, doc: withResponsibility });

    reverse(world, 'web');
    reverse(world, 'in');
    await world.open().persistence.save();
    expect(world.open().store.getState().isDirty).toBe(false);
    const reopened = await reopen(world);
    const schema = reopened.open().store.getState().schema;
    const web = schema.edges.find((edge) => edge.id === 'web')!;

    expect({ from: web.from, to: web.to, count: web.contractCount }).toEqual({
      from: { node: 'billing', port: 'left' },
      to: { node: 'order', port: 'right' },
      count: 2,
    });
    expect(schema.layout.edges.web!.waypoints).toEqual([...BENDS].reverse());
    const inEdge = schema.edges.find((edge) => edge.id === 'in')!;

    expect(`${inEdge.from.node}>${inEdge.to.node}`).toBe('billing>orders');
    await reopened.open().contracts.enter();
    const phase = reopened.open().store.getState().contracts;

    expect(phase.kind).toBe('ready');

    if (phase.kind !== 'ready') {
      return;
    }

    const [h1, h2] = phase.doc.edges.web! as { id: string; responsibility?: unknown }[];

    expect({ ids: [h1!.id, h2!.id], resp: h1!.responsibility }).toEqual({
      ids: ['h1', 'h2'],
      resp: { from: NAME_Y, to: NAME_X },
    });
    const message = phase.doc.edges.in![0] as { direction: string; responsibility: unknown };

    expect({ dir: message.direction, resp: message.responsibility }).toEqual({
      dir: 'backward',
      resp: { from: 'billing' },
    });
  });

  it('A2: the Markdown export of the reopened project says billing → order and keeps each responsibility under its own node', async () => {
    const world = await createWorld({ schema: withPorts, doc: withResponsibility });

    reverse(world, 'web');
    reverse(world, 'in');
    await world.open().persistence.save();
    const markdown = await exportMarkdown(await reopen(world), path.join(world.dir, '..', 'out1'));

    expect(lines(markdown)).toContain('- billing → order, HTTP.');
    expect(lines(markdown)).not.toContain('- order → billing, HTTP.');
    expect(lines(markdown)).toContain('### billing → order, HTTP.');
    // billing is now the initiator and its own text follows it; order is the provider with its own text
    const at = order(markdown, [
      'Responsibility: billing (initiator)',
      NAME_Y,
      'Responsibility: order (provider)',
      NAME_X,
    ]);

    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((left, right) => left - right)).toEqual(at);
    expect(markdown).not.toContain('Responsibility: billing (provider)');
    expect(markdown).not.toContain('Responsibility: order (initiator)');
    // the queue edge `in`: billing -> orders now, billing keeps its role on the queue (it reads) and its text
    expect(lines(markdown)).toContain('- billing → orders, Async.');
    expect(lines(markdown)).not.toContain('- orders → billing, Async.');
    expect(markdown).toContain('**Responsibility: billing (reads)**');
    expect(markdown).not.toContain('Responsibility: billing (publishes)');
  });
});
