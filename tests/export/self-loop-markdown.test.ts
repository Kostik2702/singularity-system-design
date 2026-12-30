// @vitest-environment node
// A connection of a node to itself is described in the Markdown spec like any other one, with the node at both ends.
// This is the export layer; the export window and SVG are in tests/e2e/editor/edges/self-loop-export.spec.ts.
import { describe, expect, it } from 'vitest';
import type { MarkdownLabels } from '@/common/types/export/export-markdown';
import { exportSchemaMarkdown } from '@/export/markdown';
import { mustParseSchema, readFixture } from '@tests/format/support';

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

  expect(start, 'the "Edges" section is missing').toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));

  return (end === -1 ? rest : rest.slice(0, end)).filter((line) => line.trim() !== '');
}

describe('Markdown export: a self-loop', () => {
  const readSchema = () => mustParseSchema(readFixture('good', 'self-loop.schema.json'));

  it('is described as an ordinary edge, one node at both ends, with type and name', () => {
    const edges = edgeSection(exportSchemaMarkdown(readSchema(), labels));

    expect(edges).toEqual([
      '- Delivery Worker → Delivery Worker, Async: Повтор.',
      '- Retry Queue → Delivery Worker, Data.',
    ]);
  });

  it('is neither lost nor doubled: exactly one line with the node at both ends', () => {
    const markdown = exportSchemaMarkdown(readSchema(), labels);
    const loops = markdown.split('\n').filter((line) => /^- (.+) → \1, /.test(line));

    expect(loops).toHaveLength(1);
  });

  it('the type comes from the edge: changing the type of the loop changes the line', () => {
    const schema = readSchema();

    schema.edges.find((edge) => edge.id === 'e_retry')!.type = 'http';
    const edges = edgeSection(exportSchemaMarkdown(schema, labels));

    expect(edges[0]).toBe('- Delivery Worker → Delivery Worker, HTTP: Повтор.');
  });
});
