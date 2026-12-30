// @vitest-environment node
// The operations on contracts carry the numbers: removal, undo, redo, copies on other edges and reopening.
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { queueGroupOf } from '@/model/contracts/queue';
import { createContractsMarkdown } from '@/export/contracts/render';
import { RU_LABELS } from '@/export/contracts/labels.fixture';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { expectNoMark } from '@tests/storage/support';
import { normalize, DANGEROUS, numbers, NEIGHBOUR, openWorld, fileOf, http } from './world';

describe('the operations carry the numbers', () => {
  const extra = () => ({ future: normalize(DANGEROUS[0]!), futureList: DANGEROUS.map(normalize) });
  const MESSAGE = {
    id: 'm1',
    form: 'async',
    description: 'same',
    name: 'Made',
    channel: 'ch',
    direction: 'forward',
  };
  const copyId = 'copy';

  const duplicated = [
    ['soap', 'e2', { form: 'soap', ...extra(), id: 's', title: 'T' }, { title: 'T (c)' }],
    ['HTTP', 'e2', http('h', extra()), {}],
    ['a message of a queue', 'q1', { ...MESSAGE, ...extra() }, { name: 'Made2' }],
  ] as const;

  it.each(
    duplicated.map(([name, edgeId, own, changed]) => [name, { edgeId, own, changed }] as const),
  )('%s: duplicated, the copy removed, opened again', async (_name, { edgeId, own, changed }) => {
    const contract = own as RawRecord;
    const world = await openWorld((id) => fileOf(id, { [edgeId]: [contract] }));

    await world.enter();
    world.do({
      type: 'duplicateContract',
      edgeId,
      contractId: contract['id'] as string,
      newId: copyId,
      titleSuffix: '(c)',
      queueNameSuffix: '2',
    });
    await world.save();
    const copy = { ...contract, id: copyId, ...changed };

    expect(await world.disk()).toBe(fileOf(world.id, { [edgeId]: [contract, copy] }));
    world.do({ type: 'removeContract', edgeId, contractId: copyId });
    await world.save();
    await world.reopen();
    await world.enter();
    world.do({ type: 'addContract', edgeId: 'e1', contract: http('new') as unknown as Contract });
    await world.save();
    expect(await world.disk()).toBe(fileOf(world.id, { e1: [http('new')], [edgeId]: [contract] }));
  });

  it('removed, undone, edited, undone, redone, opened again', async () => {
    const known = { id: 'h', form: 'http', title: 'T' };
    const file = (id: string, own: RawRecord, neighbour = NEIGHBOUR) =>
      fileOf(id, { e1: [neighbour], e2: [own, { form: 'soap', ...extra(), id: 's' }] });
    const start = { ...known, method: 'GET', path: '/a', ...extra() };
    const world = await openWorld((id) => file(id, start));

    await world.enter();
    world.do({ type: 'removeContract', edgeId: 'e2', contractId: 'h' });
    world.do({ type: 'removeContract', edgeId: 'e2', contractId: 's' });
    await world.save();
    expect(await world.disk()).toBe(fileOf(world.id, { e1: [NEIGHBOUR] }));
    world.store().undo();
    world.store().undo();
    await world.save();
    expect(await world.disk()).toBe(world.text);
    world.set({ edgeId: 'e2', contractId: 'h' }, 'path', '/b');
    world.set({ edgeId: 'e2', contractId: 'h' }, 'description', 'D');
    await world.save();
    const edited = { ...known, description: 'D', method: 'GET', path: '/b', ...extra() };

    expect(await world.disk()).toBe(file(world.id, edited));
    world.store().undo();
    world.store().undo();
    await world.save();
    expect(await world.disk()).toBe(world.text);
    world.store().redo();
    world.store().redo();
    await world.save();
    expect(await world.disk()).toBe(file(world.id, edited));
    await world.reopen();
    await world.enter();
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'new');
    await world.save();
    expect(await world.disk()).toBe(file(world.id, edited, { ...NEIGHBOUR, description: 'new' }));
  });

  it('a message of three edges has its number on each, and is one message in the spec', async () => {
    const big = { future: normalize('12345678901234567890') };
    const message = (id: string, description: string) => ({ ...MESSAGE, id, description, ...big });
    const world = await openWorld((id) =>
      fileOf(id, { q1: [message('m1', 'old')], q2: [message('m2', 'old')] }),
    );

    await world.enter();
    world.set({ edgeId: 'q1', contractId: 'm1' }, 'description', 'Fresh words');
    world.do({
      type: 'attachQueueMessage',
      edgeId: 'q3',
      newId: 'm3',
      source: { edgeId: 'q1', contractId: 'm1' },
      role: 'reads',
    });
    await world.save();
    const { schema } = world.store();

    expect(await world.disk()).toBe(
      fileOf(world.id, {
        q1: [message('m1', 'Fresh words')],
        q2: [message('m2', 'Fresh words')],
        q3: [message('m3', 'Fresh words')],
      }),
    );
    const group = queueGroupOf(schema, world.doc(), { edgeId: 'q3', contractId: 'm3' })!;

    expect([group.copies.length, group.hasConflict]).toEqual([3, false]);
    const names = new Map(schema.nodes.map((node) => [node.id, node.name] as const));
    const spec = createContractsMarkdown(RU_LABELS)
      .render(schema, world.doc(), names)
      .flat()
      .join('\n');

    expect(spec.split('Fresh words')).toHaveLength(2);
    expectNoMark(spec);
  });

  it('copies with the number spelled differently are different messages, both are kept', async () => {
    const message = (id: string, number: string) => ({ ...MESSAGE, id, future: normalize(number) });
    const world = await openWorld((id) =>
      fileOf(id, { q1: [message('m1', '1e400')], q2: [message('m2', '1E400')] }),
    );

    await world.enter();
    const group = queueGroupOf(world.store().schema, world.doc(), {
      edgeId: 'q1',
      contractId: 'm1',
    })!;

    expect([group.copies.length, group.hasConflict]).toEqual([1, true]);
  });

  it('a reversed edge, a removed node with its edges, undo, another schema and back', async () => {
    const contract = {
      id: 'h',
      form: 'http',
      responsibility: { from: 'one', to: 'two', ...numbers() },
      method: 'GET',
      path: '/a',
      ...extra(),
    };
    const damaged = {
      id: 'd',
      form: 'http',
      responsibility: normalize('-0'),
      method: 'GET',
      path: '/a',
    };
    const world = await openWorld((id) => fileOf(id, { e2: [contract, damaged] }));

    await world.enter();
    world.do({ type: 'reverseEdge', id: 'e2' });
    await world.save();
    const turned = { ...contract, responsibility: { from: 'two', to: 'one', ...numbers() } };

    expect(await world.disk()).toBe(fileOf(world.id, { e2: [turned, damaged] }));
    world.store().undo();
    world.do({ type: 'removeNodes', ids: ['c'] });
    await world.save();
    world.store().undo();
    await world.save();
    expect(world.store().schema.edges.some((edge) => edge.id === 'e2')).toBe(true);
    expect(await world.disk()).toBe(world.text);
    world.open().contracts.leave();
    world.select(world.betaId);
    await expect.poll(() => world.store().schema.id).toBe(world.betaId);
    world.select(world.id);
    await expect.poll(() => world.store().schema.id).toBe(world.id);
    await world.enter();
    world.set({ edgeId: 'e2', contractId: 'h' }, 'path', '/b');
    await world.save();
    expect(await world.disk()).toBe(
      world.text!.replace('"path": "/a",\n        "future"', '"path": "/b",\n        "future"'),
    );
  });
});
