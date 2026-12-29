import type { ContractsMarkdownRenderer } from '../../common/types/export/contracts-render';
import type {
  ContractsReadTarget,
  ExportRequest,
  ExportItem,
  SheetJob,
  ExportTextFile,
  ExportPictureFile,
} from '../../common/types/features/export/export-files';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { ProjectSchemaEntry } from '../../common/types/model/schema/project-file';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import { EXPORT_SCOPE } from '../../common/constants/features/export-scope';
import { EXPORT_STAGE } from '../../common/constants/features/export-stage';
import { EXPORT_FORMAT } from '../../common/constants/features/export-format';
import {
  exportProjectIndexMarkdown,
  exportSchemaMarkdown,
  schemaFileStem,
} from '../../export/markdown';
import { ensureContractsNamespace } from '../../i18n';
import { contractsFileOf, loadSchema } from '../../storage/projects';
import { ProjectOpError } from '../app-context';
import { contractsOrFail, readContractsOf } from './export-contracts-read';
import { ExportError } from './export-error';
import { INDEX_NAME, entryOf, exportNames } from './export-names';

export { ExportError } from './export-error';

async function collectItems(request: ExportRequest): Promise<ExportItem[]> {
  const { storage, project, schema, scope } = request;
  const entries = project.manifest.schemas;

  if (scope === EXPORT_SCOPE.currentDiagram) {
    return [{ ...entryOf(request), schema }];
  }

  const items: ExportItem[] = [];

  for (const [index, entry] of entries.entries()) {
    if (entry.id === schema.id) {
      items.push({ entry, schema, index });
      continue;
    }

    const loaded = await loadSchema(storage, project, entry.id);

    if (!loaded.ok) {
      throw new ExportError(EXPORT_STAGE.read, loaded.error.path, {
        cause: new ProjectOpError(loaded.error),
      });
    }

    items.push({ entry, schema: loaded.value, index });
  }

  return items;
}

/** Writes files into `folder`, creating it before the first one; keeps the full paths in writing order. */
function folderWriter(storage: StorageAdapter, folder: string) {
  const written: string[] = [];
  let made = false;
  const guarded = async (failingAt: () => string, task: () => Promise<void>) => {
    try {
      await task();
    } catch (cause) {
      throw new ExportError(EXPORT_STAGE.write, failingAt(), { cause });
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
  const texts: ExportTextFile[] = [];
  const nameOf = exportNames(request);

  const rendererOnce = createLazyRenderer(folder, language);

  const render = async (entry: ProjectSchemaEntry, from: SchemaFile, doc: ContractsFile | null) => {
    const name = nameOf(entry);
    // outside the `try`: a chunk that does not load is not a failure of this schema's text
    const contracts =
      doc !== null && hasContracts(doc) ? { doc, renderer: await rendererOnce() } : undefined;

    try {
      texts.push({ name, text: exportSchemaMarkdown(from, labels, contracts) });
    } catch (cause) {
      throw new ExportError(EXPORT_STAGE.render, storage.join(folder, name), { cause });
    }
  };

  const renderCurrent = async (entry: ProjectSchemaEntry) => {
    const target: ContractsReadTarget = { storage, project, entry, schemaName: schema.name };
    const doc = readContracts === undefined ? null : await contractsOrFail(readContracts, target);

    await render(entry, schema, doc);
  };

  if (scope === EXPORT_SCOPE.currentDiagram) {
    await renderCurrent(entryOf(request).entry);
  } else {
    for (const entry of project.manifest.schemas) {
      if (entry.id === schema.id) {
        await renderCurrent(entry);
        continue;
      }

      const loaded = await loadSchema(storage, project, entry.id);

      if (!loaded.ok) {
        throw new ExportError(EXPORT_STAGE.read, loaded.error.path, {
          cause: new ProjectOpError(loaded.error),
        });
      }

      const path = storage.join(project.dir, contractsFileOf(entry.file));
      const doc = await contractsOrFail(
        () => readContractsOf({ storage, project }, loaded.value, path),
        { storage, project, entry, schemaName: entry.name.trim() || schemaFileStem(entry) },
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
  if (request.format === EXPORT_FORMAT.markdown) {
    return exportMarkdown(request);
  }

  const { storage, project, format, folder, language, renderer } = request;
  const items = await collectItems(request);
  const total = project.manifest.schemas.length;
  const nameOf = exportNames(request);

  const files: ExportPictureFile[] = [];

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
      if (format === EXPORT_FORMAT.png) {
        const bytes = await renderer.png(job);

        files.push({ name, write: (path) => storage.writeBytes(path, bytes) });
      } else {
        const text = await renderer.svg(job);

        files.push({ name, write: (path) => storage.writeText(path, text) });
      }
    } catch (cause) {
      throw new ExportError(EXPORT_STAGE.render, storage.join(folder, name), { cause });
    }
  }

  const out = folderWriter(storage, folder);

  await out.ensure();

  for (const file of files) {
    await out.write(file.name, file.write);
  }

  return out.written;
}

/** Gives the renderer of the contracts section, loading it with its strings at the first call. */
function createLazyRenderer(
  folder: string,
  language: string | undefined,
): () => Promise<ContractsMarkdownRenderer> {
  // Each `import()` is a task boundary and the export of a schema without contracts must not cross it (NFR-08):
  // the renderer and its strings come only with a document that has something to render.
  let renderer: ContractsMarkdownRenderer | undefined;

  return async () => {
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
        throw new ExportError(EXPORT_STAGE.load, folder, { cause });
      }

      renderer = loaded[0].createContractsMarkdown(loaded[1].contractsMarkdownLabels(language));
    }

    return renderer;
  };
}
