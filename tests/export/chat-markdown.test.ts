// @vitest-environment node
// The Markdown spec at the export layer. The chat reference tests/fixtures/export/chat.expected.md.txt was written by
// hand from docs/concept-and-poc-plan.md before the export ran (.txt keeps prettier away); cases:
// tests/export/TEST-CASES.md.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { MarkdownLabels } from '@/common/types/export/export-markdown';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { exportSchemaMarkdown } from '@/export/markdown';
import { mustParseSchema } from '@tests/format/support';

const here = path.dirname(fileURLToPath(import.meta.url));

function read(name: string) {
  return readFileSync(path.resolve(here, '../fixtures/export', name), 'utf8');
}

const labels: MarkdownLabels = {
  nodes: 'Узлы',
  edges: 'Связи',
  notes: 'Заметки',
  schemas: 'Схемы',
  fields: { tech: 'Технология' },
};

/** Lines of the section `## <heading>` without the empty ones; an empty array when there is no such section. */
function section(markdown: string, heading: string): string[] {
  const lines = markdown.split('\n');
  const start = lines.indexOf(`## ${heading}`);

  if (start === -1) {
    return [];
  }

  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));

  return (end === -1 ? rest : rest.slice(0, end)).filter((line) => line.trim() !== '');
}

function chat() {
  return mustParseSchema(read('chat.schema.json'));
}

describe('Экспорт Markdown: пример с чатом', () => {
  it('X1: вывод равен эталону, написанному руками (файл целиком)', () => {
    expect(exportSchemaMarkdown(chat(), labels)).toBe(read('chat.expected.md.txt'));
  });

  it('X3: узел и связь — по одной строке, число строк равно числу сущностей схемы', () => {
    const schema = chat();
    const markdown = exportSchemaMarkdown(schema, labels);
    const realNodes = schema.nodes.filter((node) => node.type !== 'note');

    expect(realNodes).toHaveLength(7); // control of the input: the reference really holds 7 nodes and 7 connections
    expect(schema.edges).toHaveLength(7);
    const nodeLines = section(markdown, 'Узлы');
    const edgeLines = section(markdown, 'Связи');

    expect(nodeLines).toHaveLength(7);
    expect(edgeLines).toHaveLength(7);

    for (const realNode of realNodes) {
      const own = nodeLines.filter((nodeLine) =>
        nodeLine.startsWith(`- **${realNode.name}** (${realNode.type})`),
      );

      expect(own, `узел «${realNode.name}» описан ровно один раз со своим типом`).toHaveLength(1);
    }

    const byId = new Map(schema.nodes.map((node) => [node.id, node.name]));

    for (const edge of schema.edges) {
      const head = `${byId.get(edge.from.node)} `;
      const own = edgeLines.filter(
        (edgeLine) =>
          edgeLine.startsWith(`- ${head}`) && edgeLine.includes(` ${byId.get(edge.to.node)}, `),
      );

      expect(own.length, `связь ${edge.id} описана`).toBeGreaterThanOrEqual(1);
    }
  });

  it('X4: заметка идёт отдельным списком и не попадает ни в узлы, ни в связи', () => {
    const markdown = exportSchemaMarkdown(chat(), labels);

    expect(section(markdown, 'Заметки')).toEqual(['- **Вопрос** — Нужен ли офлайн-режим.']);
    expect(section(markdown, 'Узлы').join('\n')).not.toContain('Вопрос');
    expect(section(markdown, 'Узлы').join('\n')).not.toContain('(note)');
    expect(section(markdown, 'Связи').join('\n')).not.toContain('Вопрос');
  });

  it('X5: двусторонняя связь (WebSocket) обозначена «↔», односторонние — только «→»', () => {
    const edgeLines = section(exportSchemaMarkdown(chat(), labels), 'Связи');
    const twoWay = edgeLines.filter((edgeLine) => edgeLine.includes('↔'));

    expect(twoWay).toEqual(['- Chat UI ↔ Chat Server, WebSocket: Обмен сообщениями.']);
    const oneWay = edgeLines.filter((edgeLine) => !edgeLine.includes('↔'));

    expect(oneWay).toHaveLength(6);

    for (const line of oneWay) {
      expect(line).toContain(' → ');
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
      ...TYPES.map((nodeType, i) => ({ id: `n${i}`, type: nodeType, name: `Узел-${nodeType}` })),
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
    const markdown = exportSchemaMarkdown(mixed(), labels);
    const nodeLines = section(markdown, 'Узлы');
    const edgeLines = section(markdown, 'Связи');
    const noteLines = section(markdown, 'Заметки');

    expect(nodeLines).toHaveLength(7);
    expect(edgeLines).toHaveLength(6);
    expect(noteLines).toHaveLength(2);

    for (const nodeType of TYPES) {
      expect(
        nodeLines.filter((nodeLine) => nodeLine.startsWith(`- **Узел-${nodeType}** (${nodeType})`)),
      ).toHaveLength(1);
    }

    expect(edgeLines.filter((edgeLine) => edgeLine.includes('↔'))).toHaveLength(1);
    expect(edgeLines.filter((edgeLine) => edgeLine.includes('→'))).toHaveLength(5);
    expect(noteLines.join('\n')).toContain('Первый текст');
    expect(noteLines.join('\n')).toContain('Второй текст');
    expect([...nodeLines, ...edgeLines].join('\n')).not.toMatch(/Заметка|текст/);
  });

  it('X7: нет заметок — нет строк заметок; нет связей — нет строк связей; ничего не выдумано', () => {
    const schema = mixed();

    schema.nodes = schema.nodes.filter((node) => node.type !== 'note');
    const markdown = exportSchemaMarkdown(schema, labels);

    expect(section(markdown, 'Заметки')).toEqual([]);
    expect(markdown).not.toContain('Заметка');

    const noEdges = mixed();

    noEdges.edges = [];
    const secondMarkdown = exportSchemaMarkdown(noEdges, labels);

    expect(section(secondMarkdown, 'Связи')).toEqual([]);
    expect(section(secondMarkdown, 'Узлы')).toHaveLength(7);
    expect(secondMarkdown).not.toMatch(/[→↔]/);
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
    const markdown = exportSchemaMarkdown(empty(), labels);

    expect(markdown).toContain('Пустая');
    expect(markdown.split('\n').filter((line) => line.startsWith('- '))).toEqual([]);
    expect(markdown).not.toMatch(/[→↔]/);
  });

  it('X16: контроль — схема с одним узлом и одной связью даёт строки (проверка видит данные)', () => {
    const schema = empty();

    schema.nodes = [
      { id: 'a', type: 'service', name: 'А' },
      { id: 'b', type: 'database', name: 'Б' },
    ];
    schema.edges = [{ id: 'e', type: 'data', from: { node: 'a' }, to: { node: 'b' } }];
    const markdown = exportSchemaMarkdown(schema, labels);

    expect(markdown.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(3);
  });
});
