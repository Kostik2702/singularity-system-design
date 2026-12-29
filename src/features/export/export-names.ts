// The names of the files of an export: one per schema, all different for the disk too.
import type {
  ExportFormat,
  ExportItem,
  ExportRequest,
  TakenNames,
} from '../../common/types/features/export/export-files';
import type { ProjectSchemaEntry } from '../../common/types/model/schema/project-file';
import { EXPORT_FORMAT } from '../../common/constants/features/export-format';
import { schemaFileStem } from '../../export/markdown';
import { pathKey } from '../../storage/projects';

const EXTENSION: Record<ExportFormat, string> = { markdown: 'md', png: 'png', svg: 'svg' };

/** The schema file name with the extension of the format: `schemas/overview.json` -> `overview.png`. */
function exportFileName(entry: Pick<ProjectSchemaEntry, 'file'>, format: ExportFormat) {
  return `${schemaFileStem(entry)}.${EXTENSION[format]}`;
}

/** The file of a whole-project Markdown export that lists the schemas; no schema gets this name. */
export const INDEX_NAME = 'index.md';

/**
 * The name of the file of `entry`, else the first of `-2`, `-3`, ... that is not in `given` (`pathKey`). A suffixed
 * name also skips `asked`, the names other schemas ask for.
 */
function freeName(
  entry: ProjectSchemaEntry,
  format: ExportFormat,
  { given, asked = given }: TakenNames,
) {
  let name = exportFileName(entry, format);

  if (!given.has(pathKey(name))) {
    return name;
  }

  let suffix = 1;

  do {
    suffix += 1;
    name = `${schemaFileStem(entry)}-${suffix}.${EXTENSION[format]}`;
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
  const given = new Set(format === EXPORT_FORMAT.markdown ? [pathKey(INDEX_NAME)] : []);
  const names = new Map<ProjectSchemaEntry, string>();

  for (const entry of entries) {
    const name = freeName(entry, format, { given, asked });

    given.add(pathKey(name));
    names.set(entry, name);
  }

  return { names, given };
}

/**
 * The names of this export, one per schema. A schema of the list has the same name whether it is exported alone or
 * with the project; one outside the list takes no name of the list and not the one of the index.
 */
export function exportNames({ project, format }: ExportRequest) {
  const { names, given } = projectFileNames(project.manifest.schemas, format);

  return (entry: ProjectSchemaEntry): string =>
    names.get(entry) ?? freeName(entry, format, { given });
}

/**
 * The entry of the schema in the manifest; a schema outside it gets the entry its id would give, and `exportNames`
 * keeps its file off the names that are taken.
 */
export function entryOf(request: ExportRequest): Omit<ExportItem, 'schema'> {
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
