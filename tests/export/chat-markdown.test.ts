// @vitest-environment node
// SSD-47, §5 «Экспорт»: Markdown-спека на слое экспорта. Эталон «чата» — tests/fixtures/export/chat.expected.md.txt (расширение .txt: prettier не трогает эталон),
// написан руками по docs/concept-and-poc-plan.md §10 до запуска экспорта. Кейсы X1, X3–X7, X16: tests/export/TEST-CASES.md.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { MarkdownLabels } from '../../src/common/types/export/export-markdown';
import type { SchemaFile } from '../../src/common/types/model/schema/schema';
import { exportSchemaMarkdown } from '../../src/export/markdown';
import { mustParseSchema } from '../format/support';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (name: string) => readFileSync(path.resolve(here, '../fixtures/export', name), 'utf8');

const labels: MarkdownLabels = {
  nodes: 'Узлы',
  edges: 'Связи',
  notes: 'Заметки',
  schemas: 'Схемы',
  fields: { tech: 'Технология' },
};

/** Строки раздела `## <heading>` без пустых; пустой массив, если раздела нет. */
function section(markdown: string, heading: string): string[] {
  const lines = markdown.split('\n');
  const start = lines.indexOf(`## ${heading}`);

  if (start === -1) {
    return [];
  }

  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));

  return (end === -1 ? rest : rest.slice(0, end)).filter((l) => l.trim() !== '');
}

const chat = () => mustParseSchema(read('chat.schema.json'));

describe('Экспорт Markdown: пример с чатом', () => {
  it('X1: вывод равен эталону, написанному руками (файл целиком)', () => {
    expect(exportSchemaMarkdown(chat(), labels)).toBe(read('chat.expected.md.txt'));
  });

  it('X3: узел и связь — по одной строке, число строк равно числу сущностей схемы', () => {
    const s = chat();
    const md = exportSchemaMarkdown(s, labels);
    const realNodes = s.nodes.filter((n) => n.type !== 'note');

    expect(realNodes).toHaveLength(7); // контроль входа: эталон правда содержит 7 узлов и 7 связей
    expect(s.edges).toHaveLength(7);
    const nodeLines = section(md, 'Узлы');
    const edgeLines = section(md, 'Связи');

    expect(nodeLines).toHaveLength(7);
    expect(edgeLines).toHaveLength(7);

    for (const n of realNodes) {
      const own = nodeLines.filter((l) => l.startsWith(`- **${n.name}** (${n.type})`));

      expect(own, `узел «${n.name}» описан ровно один раз со своим типом`).toHaveLength(1);
    }

    const byId = new Map(s.nodes.map((n) => [n.id, n.name]));

    for (const e of s.edges) {
      const head = `${byId.get(e.from.node)} `;
      const own = edgeLines.filter(
        (l) => l.startsWith(`- ${head}`) && l.includes(` ${byId.get(e.to.node)}, `),
      );

      expect(own.length, `связь ${e.id} описана`).toBeGreaterThanOrEqual(1);
    }
  });

  it('X4: заметка идёт отдельным списком и не попадает ни в узлы, ни в связи', () => {
    const md = exportSchemaMarkdown(chat(), labels);

    expect(section(md, 'Заметки')).toEqual(['- **Вопрос** — Нужен ли офлайн-режим.']);
    expect(section(md, 'Узлы').join('\n')).not.toContain('Вопрос');
    expect(section(md, 'Узлы').join('\n')).not.toContain('(note)');
    expect(section(md, 'Связи').join('\n')).not.toContain('Вопрос');
  });

  it('X5: двусторонняя связь (WebSocket) обозначена «↔», односторонние — только «→»', () => {
    const edgeLines = section(exportSchemaMarkdown(chat(), labels), 'Связи');
    const twoWay = edgeLines.filter((l) => l.includes('↔'));

    expect(twoWay).toEqual(['- Chat UI ↔ Chat Server, WebSocket: Обмен сообщениями.']);
    const oneWay = edgeLines.filter((l) => !l.includes('↔'));

    expect(oneWay).toHaveLength(6);

    for (const l of oneWay) {
      expect(l).toContain(' → ');
    }

    expect(twoWay.join('')).not.toContain('→');
  });
});

describe('Экспорт Markdown: все узлы и связи, смешанная схема', () => {
  const TYPES = ['client', 'service', 'database', 'cache', 'queue', 'gateway', 'external'];
  const mixed = (): SchemaFile => ({
    formatVersion: 1,
    id: 'sch_mixed',
    kind: 'architecture',
    name: 'Смесь',
    nodes: [
      ...TYPES.map((t, i) => ({ id: `n${i}`, type: t, name: `Узел-${t}` })),
      { id: 'note1', type: 'note', name: 'Заметка один', description: 'Первый текст' },
      { id: 'note2', type: 'note', name: 'Заметка два', description: 'Второй текст' },
    ],
    edges: [
      { id: 'e0', type: 'http', from: { node: 'n0' }, to: { node: 'n1' } },
      { id: 'e1', type: 'websocket', from: { node: 'n1' }, to: { node: 'n2' } },
      { id: 'e2', type: 'grpc', from: { node: 'n2' }, to: { node: 'n3' } },
      { id: 'e3', type: 'async', from: { node: 'n4' }, to: { node: 'n3' } },
      { id: 'e4', type: 'data', from: { node: 'n5' }, to: { node: 'n6' } },
      { id: 'e5', type: 'generic', from: { node: 'n6' }, to: { node: 'n0' } },
    ],
    layout: { nodes: {}, edges: {} },
  });

  it('X6: ничего не потеряно и не задвоено: 7 узлов, 6 связей, 2 заметки', () => {
    const md = exportSchemaMarkdown(mixed(), labels);
    const nodeLines = section(md, 'Узлы');
    const edgeLines = section(md, 'Связи');
    const noteLines = section(md, 'Заметки');

    expect(nodeLines).toHaveLength(7);
    expect(edgeLines).toHaveLength(6);
    expect(noteLines).toHaveLength(2);

    for (const t of TYPES) {
      expect(nodeLines.filter((l) => l.startsWith(`- **Узел-${t}** (${t})`))).toHaveLength(1);
    }

    expect(edgeLines.filter((l) => l.includes('↔'))).toHaveLength(1);
    expect(edgeLines.filter((l) => l.includes('→'))).toHaveLength(5);
    expect(noteLines.join('\n')).toContain('Первый текст');
    expect(noteLines.join('\n')).toContain('Второй текст');
    expect([...nodeLines, ...edgeLines].join('\n')).not.toMatch(/Заметка|текст/);
  });

  it('X7: нет заметок — нет строк заметок; нет связей — нет строк связей; ничего не выдумано', () => {
    const s = mixed();

    s.nodes = s.nodes.filter((n) => n.type !== 'note');
    const md = exportSchemaMarkdown(s, labels);

    expect(section(md, 'Заметки')).toEqual([]);
    expect(md).not.toContain('Заметка');

    const noEdges = mixed();

    noEdges.edges = [];
    const md2 = exportSchemaMarkdown(noEdges, labels);

    expect(section(md2, 'Связи')).toEqual([]);
    expect(section(md2, 'Узлы')).toHaveLength(7);
    expect(md2).not.toMatch(/[→↔]/);
  });
});

describe('Экспорт Markdown: пустая схема', () => {
  const empty = (): SchemaFile => ({
    formatVersion: 1,
    id: 'sch_empty',
    kind: 'architecture',
    name: 'Пустая',
    nodes: [],
    edges: [],
    layout: { nodes: {}, edges: {} },
  });

  it('X16: не падает, называет схему и не содержит ни одной строки списка', () => {
    const md = exportSchemaMarkdown(empty(), labels);

    expect(md).toContain('Пустая');
    expect(md.split('\n').filter((l) => l.startsWith('- '))).toEqual([]);
    expect(md).not.toMatch(/[→↔]/);
  });

  it('X16: контроль — схема с одним узлом и одной связью даёт строки (проверка видит данные)', () => {
    const s = empty();

    s.nodes = [
      { id: 'a', type: 'service', name: 'А' },
      { id: 'b', type: 'database', name: 'Б' },
    ];
    s.edges = [{ id: 'e', type: 'data', from: { node: 'a' }, to: { node: 'b' } }];
    const md = exportSchemaMarkdown(s, labels);

    expect(md.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(3);
  });
});
