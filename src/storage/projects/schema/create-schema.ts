import type { SchemaFile } from '@/common/types/model/schema/schema';
import type {
  NewSchemaFile,
  SchemaCreation,
  SchemasOnDisk,
} from '@/common/types/storage/projects/schema/create-schema';
import type {
  ClockOptions,
  CreatedSchema,
  Project,
  ProjectResult,
  ProjectSuccess,
} from '@/common/types/storage/projects/project';
import type {
  CreatedSheetResult,
  KnownSheetNote,
} from '@/common/types/storage/projects/schema/sheet';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { ID_PREFIX, emptySchema, newId } from '@/model';
import {
  freeSchemaStem,
  removeIfOwnedBy,
  SCHEMA_EXTENSION,
} from '@/storage/projects/contracts/sweep';
import {
  manifestPath,
  readManifestOnDisk,
  timestamp,
  touched,
  writeChangedManifest,
} from '@/storage/projects/manifest/manifest';
import { cleanName, slugify } from '@/storage/projects/naming';
import { attempt, fail, invalidName, ok } from '@/storage/projects/result';
import { enqueueWrite } from '@/storage/projects/write-queue';
import { serializeSchema } from '@/storage/serialization';
import { writeSchema } from './schema-file';
import { SCHEMAS_DIR } from './schema-path';

const NEW_SCHEMA_KIND = 'architecture';

/**
 * The schema file first, `project.json` second: a failure in between leaves an unreferenced file,
 * never a dangling entry. See docs/code/storage.md
 */
export function createSchema(
  { adapter, project }: ProjectInStorage,
  name: string,
  options?: ClockOptions,
): Promise<CreatedSheetResult> {
  const creation: SchemaCreation = { adapter, project, name, options };

  return enqueueWrite(adapter, project.dir, () => addSchema(creation));
}

async function addSchema(creation: SchemaCreation): Promise<CreatedSheetResult> {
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

  // An unreadable project.json is refused before anything is created: no schemas/ folder, no orphan schema file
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
): Promise<CreatedSheetResult> {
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

// No name whose contracts file is held or lies on disk, and none that an entry of another window
// holds, whether its file is there or not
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

function createdAnswer(saved: ProjectSuccess<Project>, schema: SchemaFile): CreatedSheetResult {
  // The new schema is not one that came back
  const restored = saved.restored?.filter((other) => other !== schema.id);

  const answer: ProjectSuccess<CreatedSchema> & KnownSheetNote = {
    ok: true,
    value: { project: saved.value, schema },
    sheet: { confirmed: serializeSchema(schema), attempted: null },
  };

  if (restored?.length) {
    answer.restored = restored;
  }

  if (saved.gone) {
    answer.gone = saved.gone;
  }

  return answer;
}
