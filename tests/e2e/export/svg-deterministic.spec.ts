// Two exports of one schema in one run of the application write byte-equal files. Without normalising, html-to-image
// gives pseudo elements random classes and copies CSS custom properties in varying order, so the files differ.
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  asText,
  openSeeded,
  parseXml,
  runExport,
  seedProjects,
  writtenFiles,
  type Scope,
  type SeedProject,
  type Written,
} from './support';

test.use({ locale: 'ru-RU' });

interface Node {
  id: string;
  type: string;
  name: string;
}

interface Edge {
  id: string;
  type: string;
  from: string;
  to: string;
  waypoints?: { x: number; y: number }[];
}

function schema(
  id: string,
  name: string,
  {
    nodes,
    edges,
    at,
  }: { nodes: Node[]; edges: Edge[]; at: Record<string, { x: number; y: number }> },
): string {
  return JSON.stringify({
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes,
    edges: edges.map((edge) => ({
      id: edge.id,
      type: edge.type,
      from: { node: edge.from },
      to: { node: edge.to },
    })),
    layout: {
      nodes: at,
      edges: Object.fromEntries(
        edges.map((edge) => [edge.id, { waypoints: edge.waypoints ?? [] }]),
      ),
    },
  });
}

interface Case {
  id: string;
  file: string;
  name: string;
  /** Node names that must get into the picture: the control that the file carries the schema. */
  names: string[];
  text: string;
}

const CASES: Case[] = [
  {
    id: 'sch_bends001',
    file: 'schemas/bends.json',
    name: 'Изломы',
    names: ['Клиент', 'Сервис', 'Заметка'],
    text: schema('sch_bends001', 'Изломы', {
      nodes: [
        { id: 'b1', type: 'client', name: 'Клиент' },
        { id: 'b2', type: 'service', name: 'Сервис' },
        { id: 'b3', type: 'note', name: 'Заметка' },
      ],
      edges: [
        // Bends outside the nodes: the view fits to them too
        {
          id: 'be1',
          type: 'http',
          from: 'b1',
          to: 'b2',
          waypoints: [
            { x: -400, y: 600 },
            { x: 900, y: 600 },
          ],
        },
        { id: 'be2', type: 'grpc', from: 'b2', to: 'b3', waypoints: [{ x: 1200, y: -300 }] },
      ],
      at: { b1: { x: 72, y: 96 }, b2: { x: 504, y: 96 }, b3: { x: 288, y: 312 } },
    }),
  },
  {
    id: 'sch_loop0001',
    file: 'schemas/loop.json',
    name: 'Петля',
    names: ['Сам себе', 'Хранилище'],
    text: schema('sch_loop0001', 'Петля', {
      nodes: [
        { id: 'l1', type: 'service', name: 'Сам себе' },
        { id: 'l2', type: 'database', name: 'Хранилище' },
      ],
      edges: [
        { id: 'le1', type: 'http', from: 'l1', to: 'l1' },
        { id: 'le2', type: 'http', from: 'l1', to: 'l2' },
      ],
      at: { l1: { x: 72, y: 96 }, l2: { x: 432, y: 96 } },
    }),
  },
  {
    id: 'sch_empty001',
    file: 'schemas/empty.json',
    name: 'Пустая',
    names: [],
    text: schema('sch_empty001', 'Пустая', { nodes: [], edges: [], at: {} }),
  },
  {
    id: 'sch_proto001',
    file: 'schemas/proto.json',
    name: 'Прототип',
    names: ['Источник', 'Приёмник'],
    // Object.prototype keys as ids of nodes and of an edge
    text: schema('sch_proto001', 'Прототип', {
      nodes: [
        { id: 'valueOf', type: 'service', name: 'Источник' },
        { id: 'hasOwnProperty', type: 'service', name: 'Приёмник' },
      ],
      edges: [
        {
          id: 'toString',
          type: 'http',
          from: 'valueOf',
          to: 'hasOwnProperty',
          waypoints: [{ x: 300, y: 800 }],
        },
      ],
      at: { valueOf: { x: 72, y: 96 }, hasOwnProperty: { x: 432, y: 96 } },
    }),
  },
  {
    id: 'sch_text0001',
    file: 'schemas/text.json',
    name: 'Текст',
    names: ['ubd1h16', 'pseudo-0', 'Сервис «Чат»; ёж', 'a;b'],
    // A text that looks like a generated class, the new class name and CSS declarations; Cyrillic, ";" and quotes
    text: schema('sch_text0001', 'Текст', {
      nodes: [
        { id: 't1', type: 'service', name: 'ubd1h16' },
        { id: 't2', type: 'service', name: 'pseudo-0' },
        { id: 't3', type: 'client', name: 'Сервис «Чат»; ёж' },
        {
          id: 't4',
          type: 'note',
          name: `"a;b"; 'c;d' --b: 1; --a: 2; .ubd1h16::before{content: x}`,
        },
      ],
      edges: [
        { id: 'te1', type: 'http', from: 't1', to: 't2' },
        { id: 'te2', type: 'http', from: 't3', to: 't1' },
      ],
      at: {
        t1: { x: 72, y: 96 },
        t2: { x: 432, y: 96 },
        t3: { x: 72, y: 312 },
        t4: { x: 432, y: 312 },
      },
    }),
  },
];

const PROJECT: SeedProject = {
  folder: 'determinism',
  id: 'prj_determ01',
  name: 'Повтор',
  schemas: CASES.map(({ id, file, name, text }) => ({ id, file, name, text })),
};

// The whole project has three schemas: the web storage keeps its snapshot in sessionStorage, and five SVG sheets do
// not fit there (the last file is not saved on any code).
const WHOLE = ['Изломы', 'Петля', 'Текст'];
const SMALL: SeedProject = {
  folder: 'determinism-small',
  id: 'prj_determ02',
  name: 'Повтор, три листа',
  schemas: CASES.filter((testCase) => WHOLE.includes(testCase.name)).map(
    ({ id, file, name, text }) => ({
      id,
      file,
      name,
      text,
    }),
  ),
};

function sha(written: Written): string {
  return createHash('sha256').update(Uint8Array.from(written.bytes)).digest('hex');
}

/** The first place where the texts differ, with its surroundings, so that a failure shows the cause. */
function firstDifference(left: string, right: string): string {
  let i = 0;

  while (i < left.length && i < right.length && left[i] === right[i]) {
    i += 1;
  }

  return `offset ${i}: "${left.slice(Math.max(0, i - 60), i + 60)}" ≠ "${right.slice(Math.max(0, i - 60), i + 60)}"`;
}

async function exportSvg(page: Page, scope: Scope): Promise<Written[]> {
  const names = await runExport(page, scope, 'svg');
  const files = await writtenFiles(page, '.svg');

  expect(files).toHaveLength(names.length);

  return files.sort((left, right) => left.path.localeCompare(right.path));
}

function expectSameBytes(first: Written[], second: Written[]): void {
  expect(second.map((written) => written.path)).toEqual(first.map((written) => written.path));

  for (const [i, written] of first.entries()) {
    const otherWritten = second[i]!;

    expect(
      sha(otherWritten),
      `${written.path}: ${firstDifference(asText(written), asText(otherWritten))}`,
    ).toBe(sha(written));
  }
}

test.describe('SVG export: two exports in a row give the same bytes', () => {
  for (const testCase of CASES) {
    test(`schema "${testCase.name}": the current schema, twice in a row`, async ({ page }) => {
      await seedProjects(page, [PROJECT]);
      await openSeeded(page, 'Повтор', testCase.name);
      const first = await exportSvg(page, 'Текущая схема');

      expect(first).toHaveLength(1);
      // Control: the file is a parsable SVG of this schema, not a dummy
      const xml = await parseXml(page, asText(first[0]!));

      expect(xml.root).toBe('svg');
      expect(xml.stamp, 'the picture has the sheet title block').not.toBeNull();
      expect(xml.stamp).toContain(testCase.name);

      for (const name of testCase.names) {
        expect(xml.text, `node "${name}"`).toContain(name);
      }

      const second = await exportSvg(page, 'Текущая схема');

      expectSameBytes(first, second);
    });
  }

  test('the whole project twice in a row: each file equals its counterpart byte for byte', async ({
    page,
  }) => {
    test.slow();
    await seedProjects(page, [SMALL]);
    await openSeeded(page, 'Повтор, три листа', 'Изломы');
    const first = await exportSvg(page, 'Весь проект');

    expect(first).toHaveLength(WHOLE.length);
    const second = await exportSvg(page, 'Весь проект');

    expectSameBytes(first, second);
  });
});
