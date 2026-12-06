import {
  exportProjectIndexMarkdown,
  exportSchemaMarkdown,
  schemaMarkdownFileName,
  type MarkdownLabels,
} from '../../export/markdown';
import type { ProjectFile, ProjectSchemaEntry, SchemaFile } from '../../model';
import type { StorageAdapter } from '../../storage/adapter';
import { loadSchema } from '../../storage/projects';

export type ExportScope = 'currentDiagram' | 'wholeProject';
export type ExportFormat = 'markdown' | 'png' | 'svg';

/** What the stamp of an exported sheet says. */
export interface SheetStamp {
  projectName: string;
  /** Position of the schema in the project, counted from 1. */
  index: number;
  total: number;
  /** ISO timestamp. */
  modified: string;
}

export interface SheetJob {
  schema: SchemaFile;
  stamp: SheetStamp;
}

/** Draws one schema as a sheet with its stamp. Replaceable: the real one needs a browser. */
export interface SheetRenderer {
  png(job: SheetJob): Promise<Uint8Array>;
  svg(job: SheetJob): Promise<string>;
}

/** `read`: a schema file of the project; `write`: the export folder or a file in it; `render`: the picture. */
export class ExportError extends Error {
  readonly kind: 'read' | 'write' | 'render';
  readonly path: string;

  constructor(kind: 'read' | 'write' | 'render', path: string, cause?: unknown) {
    super(`Export failed (${kind}): ${path}`, cause === undefined ? undefined : { cause });
    this.name = 'ExportError';
    this.kind = kind;
    this.path = path;
  }
}

export interface ExportRequest {
  storage: StorageAdapter;
  project: { dir: string; manifest: ProjectFile };
  /** The sheet as it is in the editor now, saved or not. */
  schema: SchemaFile;
  scope: ExportScope;
  format: ExportFormat;
  folder: string;
  labels: MarkdownLabels;
  renderer: SheetRenderer;
}

const EXTENSION: Record<ExportFormat, string> = { markdown: 'md', png: 'png', svg: 'svg' };

/** The schema file name with the extension of the format: `schemas/overview.json` -> `overview.png`. */
export function exportFileName(entry: Pick<ProjectSchemaEntry, 'file'>, format: ExportFormat) {
  return `${schemaMarkdownFileName(entry).slice(0, -'.md'.length)}.${EXTENSION[format]}`;
}

interface Item {
  entry: ProjectSchemaEntry;
  schema: SchemaFile;
  index: number;
}

async function collectItems(request: ExportRequest): Promise<Item[]> {
  const { storage, project, schema, scope } = request;
  const entries = project.manifest.schemas;
  const currentIndex = entries.findIndex((entry) => entry.id === schema.id);
  const current = entries[currentIndex];
  if (scope === 'currentDiagram') {
    const entry = current ?? {
      id: schema.id,
      name: schema.name,
      file: `schemas/${schema.id}.json`,
      updatedAt: project.manifest.updatedAt,
    };
    return [{ entry, schema, index: Math.max(currentIndex, 0) }];
  }
  const items: Item[] = [];
  for (const [index, entry] of entries.entries()) {
    if (entry.id === schema.id) {
      items.push({ entry, schema, index });
      continue;
    }
    const loaded = await loadSchema(storage, project, entry.id);
    if (!loaded.ok) throw new ExportError('read', loaded.error.path);
    items.push({ entry, schema: loaded.value, index });
  }
  return items;
}

/** Writes the files into `folder` (created if missing) and returns their full paths in writing order. */
export async function runExport(request: ExportRequest): Promise<string[]> {
  const { storage, project, scope, format, folder, labels, renderer } = request;
  const items = await collectItems(request);
  const total = project.manifest.schemas.length;

  const files: { name: string; write(path: string): Promise<void> }[] = [];
  for (const { entry, schema, index } of items) {
    const name = exportFileName(entry, format);
    if (format === 'markdown') {
      const text = exportSchemaMarkdown(schema, labels);
      files.push({ name, write: (path) => storage.writeText(path, text) });
      continue;
    }
    const job: SheetJob = {
      schema,
      stamp: {
        projectName: project.manifest.name,
        index: index + 1,
        total,
        modified: entry.updatedAt ?? project.manifest.updatedAt,
      },
    };
    // Pictures are drawn one at a time before anything is written: a drawing failure leaves the folder alone.
    try {
      if (format === 'png') {
        const bytes = await renderer.png(job);
        files.push({ name, write: (path) => storage.writeBytes(path, bytes) });
      } else {
        const text = await renderer.svg(job);
        files.push({ name, write: (path) => storage.writeText(path, text) });
      }
    } catch (cause) {
      throw new ExportError('render', storage.join(folder, name), cause);
    }
  }
  if (format === 'markdown' && scope === 'wholeProject') {
    const text = exportProjectIndexMarkdown(project.manifest, labels);
    files.push({ name: 'index.md', write: (path) => storage.writeText(path, text) });
  }

  const written: string[] = [];
  let failing = folder;
  try {
    await storage.mkdir(folder);
    for (const file of files) {
      failing = storage.join(folder, file.name);
      await file.write(failing);
      written.push(failing);
    }
  } catch (cause) {
    throw new ExportError('write', failing, cause);
  }
  return written;
}
