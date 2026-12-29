import type { SchemaFile } from '../../common/types/model/schema/schema';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import type {
  NewSchemaFile,
  SchemaCreation,
  SchemasOnDisk,
} from '../../common/types/storage/create-schema';
import type {
  ClockOptions,
  CreatedSchema,
  Project,
  ProjectResult,
  ProjectSuccess,
} from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { ID_PREFIX, emptySchema, newId } from '../../model';
import { freeSchemaStem, removeIfOwnedBy, SCHEMA_EXTENSION } from './contracts-sweep';
import {
  manifestPath,
  readManifestOnDisk,
  timestamp,
  touched,
  writeChangedManifest,
} from './manifest';
import { cleanName, slugify } from './naming';
import { attempt, fail, invalidName, ok } from './result';
import { writeSchema } from './schema-file';
import { SCHEMAS_DIR } from './schema-path';
import { enqueueWrite } from './write-queue';

const NEW_SCHEMA_KIND = 'architecture';

/**
 * Adds an empty schema (kind `architecture`) at the end of the project's list. The schema file is written
 * first and `project.json` second, so a failure in between leaves an unreferenced file, never a dangling entry.
 * A `project.json` that cannot be read is refused before the first write (`manifest_unreadable`): nothing is created.
 * The name of the file is none that the project in memory or the one on disk gives to a schema. When `project.json`
 * has given it away by the time of its own write, the file moves to the next free name.
 */
export function createSchema(
  adapter: StorageAdapter,
  project: Project,
  name: string,
  options?: ClockOptions,
): Promise<ProjectResult<CreatedSchema>> {
  const creation: SchemaCreation = { adapter, project, name, options };

  return enqueueWrite(adapter, project.dir, () => addSchema(creation));
}

async function addSchema(creation: SchemaCreation): Promise<ProjectResult<CreatedSchema>> {
  const { adapter, project } = creation;
  const title = cleanName(creation.name);

  if (title === null) {
    return fail(invalidName(project.dir));
  }

  // Without project.json the folder was deleted or renamed; the mkdir below would bring a ghost project back.
  const manifest = manifestPath(adapter, project.dir);
  const present = await attempt(manifest, () => adapter.exists(manifest));

  if (!present.ok) {
    return present;
  }

  if (!present.value) {
    return fail({ code: PROJECT_ERROR.notFound, path: manifest });
  }

  // an unreadable project.json is refused before anything is created: no schemas/ folder, no orphan schema file
  const readable = await readManifestOnDisk(adapter, project.dir, project.manifest.id);

  if (!readable.ok) {
    return readable;
  }

  return writeNewSchema(creation, title, readable.value);
}

/** The schema file, then `project.json`; `disk` is what `project.json` holds before the first write. */
async function writeNewSchema(
  creation: SchemaCreation,
  title: string,
  disk: Project['manifest'] | null,
): Promise<ProjectResult<CreatedSchema>> {
  const { adapter, project } = creation;
  const schemasDir = adapter.join(project.dir, SCHEMAS_DIR);
  const onDisk = await attempt(schemasDir, async () => {
    await adapter.mkdir(schemasDir);

    return adapter.list(schemasDir);
  });

  if (!onDisk.ok) {
    return onDisk;
  }

  const base = slugify(title, 'schema');
  const file = freeSchemaFile(project, base, { names: onDisk.value, disk });
  const id = unusedSchemaId(project);
  const schema = emptySchema({ id, name: title, kind: NEW_SCHEMA_KIND });

  const filePath = adapter.join(project.dir, file);
  const written = await writeSchema(adapter, filePath, schema);

  if (!written.ok) {
    return written;
  }

  const now = timestamp(creation.options);
  const next = touched(
    project,
    { schemas: [...project.manifest.schemas, { id, file, name: title, updatedAt: now }] },
    now,
  );
  const saved = await writeChangedManifest({ adapter, dir: project.dir }, next, {
    own: { id },
    onTaken: (taken) => moveNewSchema(creation, { base, schema, path: filePath }, taken),
  });

  if (!saved.ok) {
    return saved;
  }

  return createdAnswer(saved, schema);
}

/** `onTaken`: `project.json` gave the name away, so the file moves to the next free one. */
async function moveNewSchema(
  { adapter, project }: SchemaCreation,
  { base, schema, path }: NewSchemaFile,
  disk: Project['manifest'],
): Promise<ProjectResult<string>> {
  const schemasDir = adapter.join(project.dir, SCHEMAS_DIR);
  const now = await attempt(schemasDir, () => adapter.list(schemasDir));

  if (!now.ok) {
    return now;
  }

  const other = freeSchemaFile(project, base, { names: now.value, disk });
  const moved = await writeSchema(adapter, adapter.join(project.dir, other), schema);

  if (!moved.ok) {
    return moved;
  }

  await removeIfOwnedBy(adapter, path, { key: 'id', schemaId: schema.id });

  return ok(other);
}

// a new schema takes no name whose contracts file is held by another schema or lies on disk (3.2.2), and none
// that an entry of another window holds, whether its file is there or not
function freeSchemaFile(project: Project, base: string, { names, disk }: SchemasOnDisk): string {
  const schemas = [...project.manifest.schemas, ...(disk?.schemas ?? [])];

  return `${SCHEMAS_DIR}/${freeSchemaStem(base, names, schemas)}${SCHEMA_EXTENSION}`;
}

function unusedSchemaId(project: Project): string {
  const usedIds = new Set(project.manifest.schemas.map((entry) => entry.id));
  let id = newId(ID_PREFIX.schema);

  while (usedIds.has(id)) {
    id = newId(ID_PREFIX.schema);
  }

  return id;
}

function createdAnswer(
  saved: ProjectSuccess<Project>,
  schema: SchemaFile,
): ProjectResult<CreatedSchema> {
  // the new schema is not one that came back
  const restored = saved.restored?.filter((other) => other !== schema.id);

  const answer: ProjectSuccess<CreatedSchema> = {
    ok: true,
    value: { project: saved.value, schema },
  };

  if (restored?.length) {
    answer.restored = restored;
  }

  if (saved.gone) {
    answer.gone = saved.gone;
  }

  return answer;
}
