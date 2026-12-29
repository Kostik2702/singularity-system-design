// @vitest-environment node
// SSD-89, E7f: связь узла с самим собой в Markdown-спецификации (docs/concept-and-poc-plan.md §7:
// «В Markdown она описана как обычная: «Узел → Узел, тип»», один узел на обоих концах).
// Здесь — слой экспорта на эталонном файле; через окно экспорта и в SVG — tests/e2e/editor/self-loop-export.spec.ts.
import { describe, expect, it } from 'vitest';
import type { MarkdownLabels } from '../../src/common/types/export/export-markdown';
import { exportSchemaMarkdown } from '../../src/export/markdown';
import { mustParseSchema, readFixture } from '../format/support';

const labels: MarkdownLabels = {
  nodes: 'Nodes',
  edges: 'Edges',
  notes: 'Notes',
  schemas: 'Schemas',
  fields: {},
};

function edgeSection(markdown: string): string[] {
  const lines = markdown.split('\n');
  const start = lines.indexOf('## Edges');

  expect(start, 'раздел «Edges» есть').toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));

  return (end === -1 ? rest : rest.slice(0, end)).filter((l) => l.trim() !== '');
}

describe('Экспорт Markdown: связь узла с самим собой', () => {
  const schema = () => mustParseSchema(readFixture('good', 'self-loop.schema.json'));

  it('описана как обычная связь, один узел на обоих концах, с типом и именем', () => {
    const edges = edgeSection(exportSchemaMarkdown(schema(), labels));

    expect(edges).toEqual([
      '- Delivery Worker → Delivery Worker, Async: Повтор.',
      '- Retry Queue → Delivery Worker, Data.',
    ]);
  });

  it('не теряется и не двоится: ровно одна строка с узлом на обоих концах', () => {
    const md = exportSchemaMarkdown(schema(), labels);
    const loops = md.split('\n').filter((l) => /^- (.+) → \1, /.test(l));

    expect(loops).toHaveLength(1);
  });

  it('тип берётся из связи: смена типа петли меняет строку', () => {
    const s = schema();

    s.edges.find((e) => e.id === 'e_retry')!.type = 'http';
    const edges = edgeSection(exportSchemaMarkdown(s, labels));

    expect(edges[0]).toBe('- Delivery Worker → Delivery Worker, HTTP: Повтор.');
  });
});
