import type { ContractsMarkdownRenderer } from '../../export/contracts';
import {
  exportProjectIndexMarkdown,
  exportSchemaMarkdown,
  schemaFileStem,
  type MarkdownLabels,
} from '../../export/markdown';
import { ensureContractsNamespace } from '../../i18n';
import type { ProjectSchemaEntry, SchemaFile } from '../../model';
import { contractCount, type ContractsFile } from '../../model/contracts/light';
import type { StorageAdapter } from '../../storage/adapter';
import {
  contractsFileOf,
  loadContracts,
  loadSchema,
  pathKey,
  type Project,
  type ProjectError,
  type ProjectResult,
} from '../../storage/projects';
import { ProjectOpError } from '../app-context';

export type ExportScope = 'currentDiagram' | 'wholeProject';
export type ExportFormat = 'markdown' | 'png' | 'svg';

/** What the stamp of an exported sheet says. */
interface SheetStamp {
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
  /** The language of the whole sheet; without it that of the interface. */
  language?: string;
}

/** Draws one schema as a sheet with its stamp. Replaceable: the real one needs a browser. */
export interface SheetRenderer {
  png(job: SheetJob): Promise<Uint8Array>;
  svg(job: SheetJob): Promise<string>;
}

/** Why the contracts file of a schema could not be read for the export (3.6). */
export type ContractsReadFailure =
  'missing' | 'corrupt' | 'newer_version' | 'foreign' | 'io' | 'conflict';

/**
 * `read`: a schema file of the project, or (with `contracts`) the contracts file of a schema; `write`: the export
 * folder or a file in it; `render`: the picture or the text of a schema, `path` is its export file.
 */
export class ExportError extends Error {
  readonly kind: 'read' | 'write' | 'render' | 'load';
  readonly path: string;
  /** Only for `read`: the contracts file of this schema was not read; the dialog words it by reason and name. */
  readonly contracts?: { reason: ContractsReadFailure; schemaName: string };

  constructor(
    kind: 'read' | 'write' | 'render' | 'load',
    path: string,
    cause?: unknown,
    contracts?: { reason: ContractsReadFailure; schemaName: string },
  ) {
    super(`Export failed (${kind}): ${path}`, cause === undefined ? undefined : { cause });
    this.name = 'ExportError';
    this.kind = kind;
    this.path = path;

    if (contracts !== undefined) {
      this.contracts = contracts;
    }
  }
}

interface ExportRequest {
  storage: StorageAdapter;
  project: Project;
  /** The sheet as it is in the editor now, saved or not. */
  schema: SchemaFile;
  scope: ExportScope;
  format: ExportFormat;
  folder: string;
  labels: MarkdownLabels;
  /** The language of `labels`, for all that is worded after the click; without it that of the interface. */
  language?: string;
  renderer: SheetRenderer;
  /**
   * Markdown: the contracts of `schema` as the session lends them (`Session.contracts.readForExport`): the open
   * document with its unsaved edits, else the file read around the store. Without it the schema is written
   * without contracts; the other schemas of a whole-project export are always read from disk.
   */
  readContracts?: () => Promise<ProjectResult<ContractsFile | null>>;
}

const EXTENSION: Record<ExportFormat, string> = { markdown: 'md', png: 'png', svg: 'svg' };

/** The schema file name with the extension of the format: `schemas/overview.json` -> `overview.png`. */
function exportFileName(entry: Pick<ProjectSchemaEntry, 'file'>, format: ExportFormat) {
  return `${schemaFileStem(entry)}.${EXTENSION[format]}`;
}

/** The file of a whole-project Markdown export that lists the schemas; no schema gets this name. */
const INDEX_NAME = 'index.md';

/**
 * The name of the file of `entry`, else the first of `-2`, `-3`, ... that is not in `given` (`pathKey`). A suffixed
 * name also skips `asked`, the names other schemas ask for.
 */
function freeName(
  entry: ProjectSchemaEntry,
  format: ExportFormat,
  given: ReadonlySet<string>,
  asked = given,
) {
  let name = exportFileName(entry, format);

  if (!given.has(pathKey(name))) {
    return name;
  }

  let n = 1;

  do {
    n += 1;
    name = `${schemaFileStem(entry)}-${n}.${EXTENSION[format]}`;
  } while (asked.has(pathKey(name)) || given.has(pathKey(name)));

  return name;
}

/**
 * The file names of the schemas of the list, all different for the disk too (`pathKey`), and `given`, every name
 * taken by them or by the Markdown index. In project order: the first schema of a name keeps it, the next ones
 * get `-2`, `-3`, ... skipping every name some schema asks for.
 */
function projectFileNames(entries: readonly ProjectSchemaEntry[], format: ExportFormat) {
  const asked = new Set(entries.map((entry) => pathKey(exportFileName(entry, format))));
  const given = new Set(format === 'markdown' ? [pathKey(INDEX_NAME)] : []);
  const names = new Map<ProjectSchemaEntry, string>();

  for (const entry of entries) {
    const name = freeName(entry, format, given, asked);

    given.add(pathKey(name));
    names.set(entry, name);
  }

  return { names, given };
}

/**
 * The names of this export, one per schema. A schema of the list has the same name whether it is exported alone or
 * with the project; one outside the list takes no name of the list and not the one of the index.
 */
function exportNames({ project, format }: ExportRequest) {
  const { names, given } = projectFileNames(project.manifest.schemas, format);

  return (entry: ProjectSchemaEntry): string => names.get(entry) ?? freeName(entry, format, given);
}

interface Item {
  entry: ProjectSchemaEntry;
  schema: SchemaFile;
  index: number;
}

/**
 * The entry of the schema in the manifest; a schema outside it gets the entry its id would give, and `exportNames`
 * keeps its file off the names that are taken.
 */
function entryOf(request: ExportRequest): { entry: ProjectSchemaEntry; index: number } {
  const { project, schema } = request;
  const index = project.manifest.schemas.findIndex((entry) => entry.id === schema.id);
  const entry = project.manifest.schemas[index] ?? {
    id: schema.id,
    name: schema.name,
    file: `schemas/${schema.id}.json`,
    updatedAt: project.manifest.updatedAt,
  };

  return { entry, index: Math.max(index, 0) };
}

async function collectItems(request: ExportRequest): Promise<Item[]> {
  const { storage, project, schema, scope } = request;
  const entries = project.manifest.schemas;

  if (scope === 'currentDiagram') {
    return [{ ...entryOf(request), schema }];
  }

  const items: Item[] = [];

  for (const [index, entry] of entries.entries()) {
    if (entry.id === schema.id) {
      items.push({ entry, schema, index });
      continue;
    }

    const loaded = await loadSchema(storage, project, entry.id);

    if (!loaded.ok) {
      throw new ExportError('read', loaded.error.path, new ProjectOpError(loaded.error));
    }

    items.push({ entry, schema: loaded.value, index });
  }

  return items;
}

/** Why a contracts read failed, in the words of the export error. */
function readFailureOf(code: ProjectError['code']): ContractsReadFailure {
  switch (code) {
    case 'not_found':
      return 'missing';
    case 'corrupt':
    case 'newer_version':
      return code;
    case 'schema_mismatch':
      return 'foreign';
    case 'contracts_path_conflict':
      return 'conflict';
    default:
      return 'io';
  }
}

/**
 * The contracts of a schema that is not open, read from disk around any store (3.6): `null` when the schema
 * has none and the index promises none. The same outcomes as `Session.contracts.readForExport`.
 */
async function readContractsOf(
  storage: StorageAdapter,
  project: Project,
  schema: SchemaFile,
  path: string,
): Promise<ProjectResult<ContractsFile | null>> {
  const loaded = await loadContracts(storage, project, schema.id);

  if (!loaded.ok) {
    return loaded;
  }

  const found = loaded.value;

  if (found.kind === 'ours') {
    return { ok: true, value: found.doc };
  }

  if (found.kind === 'foreign') {
    return { ok: false, error: { code: 'schema_mismatch', path, schemaId: found.ownerId } };
  }

  // absent, or the file of a deleted schema: no contracts, unless the schema says there should be some
  const promised = schema.edges.some((edge) => contractCount(edge) > 0);

  return promised ? { ok: false, error: { code: 'not_found', path } } : { ok: true, value: null };
}

/** Loads the strings of the contracts view; a chunk that does not come is an `ExportError` of kind `load`. */
async function contractsNamespaceOrFail(path: string): Promise<void> {
  try {
    await ensureContractsNamespace();
  } catch (cause) {
    throw new ExportError('load', path, cause);
  }
}

/** The contracts of the schema, or the `ExportError` that says which file was not read and why (В-6). */
async function contractsOrFail(
  read: () => Promise<ProjectResult<ContractsFile | null>>,
  storage: StorageAdapter,
  project: Project,
  entry: ProjectSchemaEntry,
  schemaName: string,
): Promise<ContractsFile | null> {
  let result: ProjectResult<ContractsFile | null>;

  try {
    result = await read();
  } catch (cause) {
    // a chunk of the storage that does not come is an error of the read, like any other
    const path = storage.join(project.dir, contractsFileOf(entry.file));

    await contractsNamespaceOrFail(path);

    throw new ExportError('read', path, cause, { reason: 'io', schemaName });
  }

  if (result.ok) {
    return result.value;
  }

  // the dialog words a failed read in the `contracts` namespace, which the export no longer loads up front
  await contractsNamespaceOrFail(result.error.path);

  throw new ExportError('read', result.error.path, undefined, {
    reason: readFailureOf(result.error.code),
    schemaName,
  });
}

/** Writes files into `folder`, creating it before the first one; keeps the full paths in writing order. */
function folderWriter(storage: StorageAdapter, folder: string) {
  const written: string[] = [];
  let made = false;
  const guarded = async (failingAt: () => string, task: () => Promise<void>) => {
    try {
      await task();
    } catch (cause) {
      throw new ExportError('write', failingAt(), cause);
    }
  };

  const ensure = () =>
    guarded(
      () => folder,
      async () => {
        if (made) {
          return;
        }

        await storage.mkdir(folder);
        made = true;
      },
    );

  return {
    written,
    ensure,
    async write(name: string, put: (path: string) => Promise<void>): Promise<void> {
      await ensure();
      const path = storage.join(folder, name);

      await guarded(
        () => path,
        async () => {
          await put(path);
          written.push(path);
        },
      );
    },
  };
}

/** A document with no contract at all renders to the same bytes as no document (S-17.2). */
const hasContracts = (doc: ContractsFile): boolean =>
  Object.values(doc.edges).some((list) => list.length > 0);

/**
 * Markdown, one schema at a time (3.6): the schema, then its contracts, the text is rendered, both are let go,
 * then the next one. A whole-project export holds one foreign schema with its contracts and the finished texts,
 * not the project. Nothing is written before every read has succeeded: a failed read leaves no file.
 */
async function exportMarkdown(request: ExportRequest): Promise<string[]> {
  const { storage, project, schema, scope, folder, labels, language, readContracts } = request;
  const texts: { name: string; text: string }[] = [];
  const nameOf = exportNames(request);

  // Each `import()` is a task boundary and the export of a schema without contracts must not cross it (NFR-08):
  // the renderer and its strings come only with a document that has something to render.
  let renderer: ContractsMarkdownRenderer | undefined;
  const rendererOnce = async (): Promise<ContractsMarkdownRenderer> => {
    if (renderer === undefined) {
      let loaded;

      try {
        loaded = await Promise.all([
          import('../../export/contracts'),
          import('./contracts-labels'),
          ensureContractsNamespace(language),
        ]);
      } catch (cause) {
        // nothing is cached on a failure, so the next export tries the chunks again
        throw new ExportError('load', folder, cause);
      }

      renderer = loaded[0].createContractsMarkdown(loaded[1].contractsMarkdownLabels(language));
    }

    return renderer;
  };

  const render = async (entry: ProjectSchemaEntry, from: SchemaFile, doc: ContractsFile | null) => {
    const name = nameOf(entry);
    // outside the `try`: a chunk that does not load is not a failure of this schema's text
    const contracts =
      doc !== null && hasContracts(doc) ? { doc, renderer: await rendererOnce() } : undefined;

    try {
      texts.push({ name, text: exportSchemaMarkdown(from, labels, contracts) });
    } catch (cause) {
      throw new ExportError('render', storage.join(folder, name), cause);
    }
  };

  const renderCurrent = async (entry: ProjectSchemaEntry) => {
    const doc =
      readContracts === undefined
        ? null
        : await contractsOrFail(readContracts, storage, project, entry, schema.name);

    await render(entry, schema, doc);
  };

  if (scope === 'currentDiagram') {
    await renderCurrent(entryOf(request).entry);
  } else {
    for (const entry of project.manifest.schemas) {
      if (entry.id === schema.id) {
        await renderCurrent(entry);
        continue;
      }

      const loaded = await loadSchema(storage, project, entry.id);

      if (!loaded.ok) {
        throw new ExportError('read', loaded.error.path, new ProjectOpError(loaded.error));
      }

      const path = storage.join(project.dir, contractsFileOf(entry.file));
      const doc = await contractsOrFail(
        () => readContractsOf(storage, project, loaded.value, path),
        storage,
        project,
        entry,
        entry.name.trim() || schemaFileStem(entry),
      );

      await render(entry, loaded.value, doc);
    }

    const index = exportProjectIndexMarkdown(project.manifest, labels, nameOf);

    texts.push({ name: INDEX_NAME, text: index });
  }

  const out = folderWriter(storage, folder);

  for (const { name, text } of texts) {
    await out.write(name, (path) => storage.writeText(path, text));
  }

  return out.written;
}

/** Writes the files into `folder` (created if missing) and returns their full paths in writing order. */
export async function runExport(request: ExportRequest): Promise<string[]> {
  if (request.format === 'markdown') {
    return exportMarkdown(request);
  }

  const { storage, project, format, folder, language, renderer } = request;
  const items = await collectItems(request);
  const total = project.manifest.schemas.length;
  const nameOf = exportNames(request);

  const files: { name: string; write(path: string): Promise<void> }[] = [];

  for (const { entry, schema, index } of items) {
    const name = nameOf(entry);
    const job: SheetJob = {
      schema,
      language,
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

  const out = folderWriter(storage, folder);

  await out.ensure();

  for (const file of files) {
    await out.write(file.name, file.write);
  }

  return out.written;
}
