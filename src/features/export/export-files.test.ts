import { describe, expect, it } from 'vitest';
import { sampleSchema } from '../../canvas/fixtures';
import type { ProjectFile } from '../../model';
import { MemoryStorage } from '../../storage/adapters/memory/memory-storage';
import { runExport, type ExportFormat, type SheetRenderer } from './export-files';

const LABELS = { nodes: 'Nodes', edges: 'Edges', notes: 'Notes', schemas: 'Schemas', fields: {} };
const UPDATED = '2026-01-01T00:00:00Z';

const renderer: SheetRenderer = {
  png: async () => new Uint8Array([1]),
  svg: async () => '<svg/>',
};

function manifest(files: string[]): ProjectFile {
  return {
    formatVersion: 1,
    id: 'prj_1',
    name: 'P',
    createdAt: UPDATED,
    updatedAt: UPDATED,
    schemas: files.map((file, i) => ({ id: `sch_${i}`, file, name: `S${i}`, updatedAt: UPDATED })),
  };
}

/** Exports the sample schema (id `sch_1`) with a manifest of `files`; returns the paths written. */
async function namesFor(format: ExportFormat, files: string[]) {
  const storage = new MemoryStorage();
  const schema = sampleSchema();
  schema.id = 'sch_1';
  const written = await runExport({
    storage,
    project: { dir: '/p', manifest: manifest(files) },
    schema,
    scope: 'currentDiagram',
    format,
    folder: '/out',
    labels: LABELS,
    renderer,
  });
  return written;
}

describe('the names of the exported files', () => {
  const files = ['schemas/overview.json', 'schemas/chat.v2.json'];

  it.each([
    ['markdown', '/out/chat.v2.md'],
    ['png', '/out/chat.v2.png'],
    ['svg', '/out/chat.v2.svg'],
  ] as const)(
    'a schema of the manifest: %s is %s, from the stem of its file',
    async (format, expected) => {
      expect(await namesFor(format, files)).toEqual([expected]);
    },
  );

  it('a schema outside the manifest is named after its id', async () => {
    expect(await namesFor('png', ['schemas/other.json'])).toEqual(['/out/sch_1.png']);
    expect(await namesFor('markdown', [])).toEqual(['/out/sch_1.md']);
  });

  it('a file without a folder or a backslash path gives the same stem', async () => {
    expect(await namesFor('svg', ['a.json', 'schemas\\win.json'])).toEqual(['/out/win.svg']);
  });

  it('every format of one schema shares the stem', async () => {
    const stems = await Promise.all(
      (['markdown', 'png', 'svg'] as const).map(async (format) => {
        const [path] = await namesFor(format, files);
        return path?.replace(/\.[^.]+$/, '');
      }),
    );
    expect(new Set(stems).size).toBe(1);
  });
});
