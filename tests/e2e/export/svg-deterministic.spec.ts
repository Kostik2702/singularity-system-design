// Экспорт SVG детерминирован: два экспорта одной и той же схемы подряд, в одном запуске
// приложения, записывают побайтно одинаковые файлы. Без нормализации html-to-image даёт
// псевдоэлементам случайные классы и копирует пользовательские свойства CSS в разном порядке,
// поэтому на таком коде второй файл отличается от первого.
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

type Node = { id: string; type: string; name: string };
type Edge = {
  id: string;
  type: string;
  from: string;
  to: string;
  waypoints?: { x: number; y: number }[];
};

function schema(
  id: string,
  name: string,
  nodes: Node[],
  edges: Edge[],
  at: Record<string, { x: number; y: number }>,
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
  /** Названия узлов, которые должны попасть в картинку: контроль, что файл несёт схему. */
  names: string[];
  text: string;
}

const CASES: Case[] = [
  {
    id: 'sch_bends001',
    file: 'schemas/bends.json',
    name: 'Изломы',
    names: ['Клиент', 'Сервис', 'Заметка'],
    text: schema(
      'sch_bends001',
      'Изломы',
      [
        { id: 'b1', type: 'client', name: 'Клиент' },
        { id: 'b2', type: 'service', name: 'Сервис' },
        { id: 'b3', type: 'note', name: 'Заметка' },
      ],
      [
        // изломы и вне узлов: вид подстраивается под них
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
      { b1: { x: 72, y: 96 }, b2: { x: 504, y: 96 }, b3: { x: 288, y: 312 } },
    ),
  },
  {
    id: 'sch_loop0001',
    file: 'schemas/loop.json',
    name: 'Петля',
    names: ['Сам себе', 'Хранилище'],
    text: schema(
      'sch_loop0001',
      'Петля',
      [
        { id: 'l1', type: 'service', name: 'Сам себе' },
        { id: 'l2', type: 'database', name: 'Хранилище' },
      ],
      [
        { id: 'le1', type: 'http', from: 'l1', to: 'l1' },
        { id: 'le2', type: 'http', from: 'l1', to: 'l2' },
      ],
      { l1: { x: 72, y: 96 }, l2: { x: 432, y: 96 } },
    ),
  },
  {
    id: 'sch_empty001',
    file: 'schemas/empty.json',
    name: 'Пустая',
    names: [],
    text: schema('sch_empty001', 'Пустая', [], [], {}),
  },
  {
    id: 'sch_proto001',
    file: 'schemas/proto.json',
    name: 'Прототип',
    names: ['Источник', 'Приёмник'],
    // ключи Object.prototype как идентификаторы узлов и ребра
    text: schema(
      'sch_proto001',
      'Прототип',
      [
        { id: 'valueOf', type: 'service', name: 'Источник' },
        { id: 'hasOwnProperty', type: 'service', name: 'Приёмник' },
      ],
      [
        {
          id: 'toString',
          type: 'http',
          from: 'valueOf',
          to: 'hasOwnProperty',
          waypoints: [{ x: 300, y: 800 }],
        },
      ],
      { valueOf: { x: 72, y: 96 }, hasOwnProperty: { x: 432, y: 96 } },
    ),
  },
  {
    id: 'sch_text0001',
    file: 'schemas/text.json',
    name: 'Текст',
    names: ['ubd1h16', 'pseudo-0', 'Сервис «Чат»; ёж', 'a;b'],
    // текст, похожий на сгенерированный класс, на новое имя класса и на объявления CSS;
    // кириллица, «;» и кавычки
    text: schema(
      'sch_text0001',
      'Текст',
      [
        { id: 't1', type: 'service', name: 'ubd1h16' },
        { id: 't2', type: 'service', name: 'pseudo-0' },
        { id: 't3', type: 'client', name: 'Сервис «Чат»; ёж' },
        {
          id: 't4',
          type: 'note',
          name: `"a;b"; 'c;d' --b: 1; --a: 2; .ubd1h16::before{content: x}`,
        },
      ],
      [
        { id: 'te1', type: 'http', from: 't1', to: 't2' },
        { id: 'te2', type: 'http', from: 't3', to: 't1' },
      ],
      {
        t1: { x: 72, y: 96 },
        t2: { x: 432, y: 96 },
        t3: { x: 72, y: 312 },
        t4: { x: 432, y: 312 },
      },
    ),
  },
];

const PROJECT: SeedProject = {
  folder: 'determinism',
  id: 'prj_determ01',
  name: 'Повтор',
  schemas: CASES.map(({ id, file, name, text }) => ({ id, file, name, text })),
};

// Весь проект — на трёх схемах: хранилище веб-сборки держит снимок в sessionStorage, и пять
// листов SVG в него не помещаются (последний файл не сохраняется ни на каком коде).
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

/** Первое место, где тексты расходятся, с окрестностью: чтобы падение показывало причину. */
function firstDifference(left: string, right: string): string {
  let i = 0;

  while (i < left.length && i < right.length && left[i] === right[i]) {
    i += 1;
  }

  return `смещение ${i}: «${left.slice(Math.max(0, i - 60), i + 60)}» ≠ «${right.slice(Math.max(0, i - 60), i + 60)}»`;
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

test.describe('Экспорт SVG: два экспорта подряд дают одинаковые байты', () => {
  for (const testCase of CASES) {
    test(`схема «${testCase.name}»: текущая схема, два раза подряд`, async ({ page }) => {
      await seedProjects(page, [PROJECT]);
      await openSeeded(page, 'Повтор', testCase.name);
      const first = await exportSvg(page, 'Текущая схема');

      expect(first).toHaveLength(1);
      // контроль: файл — разбираемый SVG этой схемы, а не пустышка
      const xml = await parseXml(page, asText(first[0]!));

      expect(xml.root).toBe('svg');
      expect(xml.stamp, 'в картинке есть штамп листа').not.toBeNull();
      expect(xml.stamp).toContain(testCase.name);

      for (const name of testCase.names) {
        expect(xml.text, `узел «${name}»`).toContain(name);
      }

      const second = await exportSvg(page, 'Текущая схема');

      expectSameBytes(first, second);
    });
  }

  test('весь проект, два раза подряд: каждый файл побайтно равен своему', async ({ page }) => {
    test.slow();
    await seedProjects(page, [SMALL]);
    await openSeeded(page, 'Повтор, три листа', 'Изломы');
    const first = await exportSvg(page, 'Весь проект');

    expect(first).toHaveLength(WHOLE.length);
    const second = await exportSvg(page, 'Весь проект');

    expectSameBytes(first, second);
  });
});
