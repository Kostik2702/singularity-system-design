// @vitest-environment node
// A contracts file that is not read or is read as before, and what the spec, other files and a byte copy hold.
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { describeContract } from '@/model/contracts/describe';
import { readContract } from '@/model/contracts/read';
import { createContractsMarkdown } from '@/export/contracts/render';
import { RU_LABELS } from '@/export/contracts/labels.fixture';
import {
  parseProjectFile,
  parseSchemaFile,
  serializeProject,
  serializeSchema,
} from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { expectNoMark } from '@tests/storage/support';
import { normalize, pretty, openWorld, fileOf, http, withNeighbour, editNeighbour } from './world';

function reasonOf(world: Awaited<ReturnType<typeof openWorld>>): unknown {
  const phase = world.phase();

  if (phase.kind !== 'blocked') {
    return phase.kind;
  }

  const { block } = phase;

  return [block.code, 'reason' in block ? block.reason : undefined];
}

/** The schema is changed and saved with the contracts blocked: the file keeps its bytes. */
async function expectUntouched(world: Awaited<ReturnType<typeof openWorld>>) {
  world.moveNode(77);
  await world.save();
  expect(await world.disk()).toBe(world.text);
}

describe('a file that is not read, or read as before', () => {
  it.each(['12345678901234567890.', '0012345678901234567890', '+1e400', '1e400x', '1e'])(
    '%s on line 7 stays wrong, the line is the one of the file',
    async (wrong) => {
      const world = await openWorld(
        (id) =>
          `{\n"schemaId": "${id}",\n"a": 12345678901234567890,\n"formatVersion": 1,\n"edges": {},\n"b": 1,\n"c": ${wrong}\n}`,
      );

      await world.enter();
      expect(reasonOf(world)).toEqual(['corrupt', { kind: 'json', line: 7 }]);
      await expectUntouched(world);
    },
  );

  const root = (id: string, version: string, { edges = '{}', key = '"formatVersion"' } = {}) =>
    `{${key}: ${version}, "schemaId": "${id}", "edges": ${edges}}`;

  it.each([
    ['a version of 20 digits', (id: string) => root(id, '12345678901234567890'), 'newer_version'],
    [
      'the same under an escaped key',
      (id: string) => root(id, '12345678901234567890', { key: '"format\\u0056ersion"' }),
      'newer_version',
    ],
    ['the version 1e400', (id: string) => root(id, '1e400'), 'formatVersion'],
    ['a file that is 1e400', () => '1e400', ''],
    ['edges is 1e400', (id: string) => root(id, '1', { edges: '1e400' }), 'edges'],
  ])('%s', async (_name, text, outcome) => {
    const world = await openWorld(text);

    await world.enter();
    expect(reasonOf(world)).toEqual(
      outcome === 'newer_version'
        ? [outcome, undefined]
        : ['corrupt', { kind: 'shape', at: outcome }],
    );

    if (outcome === 'newer_version') {
      expect(await world.open().contracts.startOver()).toBeNull();
    }

    await expectUntouched(world);
  });

  it('a "formatVersion" of a contract is an unknown key of it', async () => {
    const soap = { form: 'soap', formatVersion: normalize('12345678901234567890'), id: 's' };
    const world = await openWorld(withNeighbour([soap]));

    await world.enter();
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'new');
    await world.save();
    expect(await world.disk()).toBe(editNeighbour(world.text!));
  });

  it('a number under 2000 lists', async () => {
    let value: unknown = normalize('1e400');

    for (let i = 0; i < 2000; i++) {
      value = [value];
    }

    const world = await openWorld(withNeighbour([{ form: 'soap', id: 's', x: value }]));

    await world.enter();
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'new');
    await world.save();
    // Not `toBe`: a difference of texts of 4 MB is not to be printed
    expect((await world.disk()) === editNeighbour(world.text!)).toBe(true);
  });

  const MARK = '"\\u0000n"';
  const soapWith = (id: string, inside: string) =>
    `{"formatVersion":1,"schemaId":"${id}","edges":{"e2":[{"form":"soap","id":"s",${inside}}]}}`;

  it.each([
    [
      'in the root',
      (id: string) => `{${MARK}:"1","formatVersion":1,"schemaId":"${id}","edges":{}}`,
      '',
    ],
    [
      'as the id of an edge',
      (id: string) => `{"formatVersion":1,"schemaId":"${id}","edges":{${MARK}:[]}}`,
      'edges',
    ],
    ['alone in an object', (id: string) => soapWith(id, `"x":{${MARK}:"1e400"}`), 'edges.e2[0].x'],
    [
      'next to other keys',
      (id: string) => soapWith(id, `"x":{"a":1,${MARK}:"1"}`),
      'edges.e2[0].x',
    ],
    [
      'spelled with escapes, in a list, next to a number of its own',
      (id: string) => soapWith(id, `"y":1e400,"x":[0,{"\\u0000\\u006e":"1e400"}]`),
      'edges.e2[0].x[1]',
    ],
  ])('a file with the key of the mark %s is refused and kept', async (_name, text, at) => {
    const world = await openWorld(text);

    await world.enter();
    expect(reasonOf(world)).toEqual(['corrupt', { kind: 'shape', at }]);
    await expectUntouched(world);
    const started = await world.open().contracts.startOver();

    expect(await world.disk(started!.copy!)).toBe(world.text);
    expect(await world.disk()).toBe(fileOf(world.id, {}));
  });

  it('the name of the mark as a text is a text', async () => {
    const contract = { id: 'h', form: 'http', description: '\u0000n', method: 'GET', path: '/a' };
    const world = await openWorld(
      withNeighbour([contract, { form: 'soap', id: 's', x: ['\u0000n', normalize('-0')] }]),
    );

    await world.enter();
    world.set({ edgeId: 'e1', contractId: 'cn' }, 'description', 'new');
    await world.save();
    expect(await world.disk()).toBe(editNeighbour(world.text!));
  });

  it('a newer version goes before the key of the mark, wrong JSON goes before both', async () => {
    const world = await openWorld((id) => soapWith(id, `${MARK}:"1"`).replace('n":1', 'n":2'));

    await world.enter();
    expect(reasonOf(world)).toEqual(['newer_version', undefined]);
    expect(await world.open().contracts.startOver()).toBeNull();
    await expectUntouched(world);
    const otherWorld = await openWorld(
      (id) =>
        `{\n"formatVersion": 1,\n${MARK}: 1,\n"schemaId": "${id}",\n"edges": {},\n"b": 1,\n"c": [1,]\n}`,
    );

    await otherWorld.enter();
    expect(reasonOf(otherWorld)).toEqual(['corrupt', { kind: 'json', line: 7 }]);
    await expectUntouched(otherWorld);
  });
});

/** A schema file with its own number at a known and at an unknown place. */
function keptSchema(extra: RawRecord = {}) {
  const node = { id: 'a', type: 'service', name: 'A' };
  const edge = { id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'a' } };
  const props = {
    big: normalize('12345678901234567890'),
    inf: normalize('1e400'),
    ...extra,
    zero: normalize('-0'),
  };
  const layout = { nodes: { a: { x: 0, y: 0 } }, edges: {} };
  const head = { formatVersion: 1, id: 's', kind: 'architecture', name: 'S' };

  return pretty({
    ...head,
    nodes: [{ ...node, props }],
    edges: [{ ...edge, future: normalize('12345678901234567890') }],
    layout,
  });
}

function keptProject(extra: RawRecord = {}) {
  const at = '2020-01-02T00:00:00.000Z';
  const known = {
    formatVersion: 1,
    id: 'p',
    name: 'P',
    createdAt: at,
    updatedAt: at,
    schemas: [],
  };

  return pretty({ ...known, future: { big: normalize('12345678901234567890'), ...extra } });
}

describe('what is written elsewhere', () => {
  it('the spec has neither the mark nor the numbers of a contract it could not read', async () => {
    const soap = {
      description: normalize('1e400'),
      form: 'soap',
      id: 's',
      responsibility: { from: normalize('-0'), to: 'Второй отвечает' },
      title: normalize('12345678901234567890'),
    };
    const world = await openWorld(withNeighbour([soap, normalize('1e400')]));

    await world.enter();
    const doc = unwrap(await world.open().contracts.readForExport())!;
    const { schema } = world.store();
    const names = new Map(schema.nodes.map((node) => [node.id, node.name] as const));
    const spec = createContractsMarkdown(RU_LABELS).render(schema, doc, names).flat().join('\n');

    expect(spec).toContain('Сосед');
    expect(spec).toContain('Второй отвечает');
    expect(spec).toContain('Новый контракт');
    expect(spec).toContain('незнакомая форма');
    expectNoMark(spec);

    for (const literal of ['1e400', '-0', '12345678901234567890']) {
      expect(spec).not.toContain(literal);
    }

    const description = describeContract(readContract(world.doc().edges['e2']![0]), 'http');

    expect([description.title, description.flags.isUnknownForm]).toEqual([null, true]);
  });

  it('the schema file and project.json keep their numbers too, an object with the key of the mark is refused', () => {
    const own = { '\u0000n': '1e400' };
    const read = parseSchemaFile(keptSchema());

    expect(read.ok && serializeSchema(read.data)).toBe(keptSchema());
    expect(parseSchemaFile(keptSchema({ own }))).toMatchObject({
      ok: false,
      errors: [{ code: 'reserved_key', path: 'nodes[0].props.own' }],
    });
    const project = parseProjectFile(keptProject());

    expect(project.ok && serializeProject(project.data)).toBe(keptProject());
    expect(parseProjectFile(keptProject({ own }))).toMatchObject({
      ok: false,
      errors: [{ code: 'reserved_key', path: 'future.own' }],
    });
  });

  it('a file that appeared is copied by its bytes', async () => {
    const world = await openWorld(null);

    await world.enter();
    const mine = http('mine') as unknown as Contract;

    world.do({ type: 'addContract', edgeId: 'e1', contract: mine });
    const soap = `{"id":"s","form":"soap","x":[1.0,-0,\t1e400,12345678901234567890]}`;
    const theirs = `{"schemaId":"${world.id}",\r\n "formatVersion":1,"edges":{"e2":[${soap}]}}`;

    await world.storage.writeText(world.contractsPath, theirs);
    await world.save();
    const copies = await world.copies();

    expect(copies).toHaveLength(1);
    expect(await world.disk(copies[0]!)).toBe(theirs);
    expect(await world.disk()).toBe(fileOf(world.id, { e1: [http('mine')] }));
  });
});
