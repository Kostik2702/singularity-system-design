import type { ManifestOwnEntry } from '../../common/types/storage/manifest';
import type { Project, ProjectResult } from '../../common/types/storage/project';
import type { FreeSchemaFile } from '../../common/types/storage/contracts-sweep';
import type { RetakenTarget, SaveTarget, SchemaSave } from '../../common/types/storage/save-schema';
import { freeFileFor, removeIfOwnedBy } from './contracts-sweep';
import { timestamp, touched, writeChangedManifest } from './manifest';
import { ok } from './result';
import { writeSchema } from './schema-file';

/** The schema file (unless only the entry is missing), then `project.json`. */
export async function writeTarget(
  save: SchemaSave,
  target: SaveTarget,
): Promise<ProjectResult<Project>> {
  const { adapter, project, schema } = save;
  const { index, file, recordOnly } = target;
  const path = adapter.join(project.dir, file);

  save.kept = recordOnly;

  if (!recordOnly) {
    const written = await writeSchema(adapter, path, schema);

    if (!written.ok) {
      return written;
    }

    save.wrote = true;
  }

  save.filled = target.absent;
  save.movedAway = false;
  const now = timestamp(save.options);
  const schemas = project.manifest.schemas.map((e, i) =>
    i === index ? { ...e, file, name: schema.name, updatedAt: now } : e,
  );
  const next = touched(project, { schemas }, now);

  const saved = await writeChangedManifest({ adapter, dir: project.dir }, next, {
    own: ownEntryOf(save, target),
    onTaken: (fresh) =>
      retakeName(save, { known: target.known, recordOnly: target.recordOnly, path }, fresh),
  });

  return saved;
}

export function freeFileOf(
  { adapter, project, schema }: SchemaSave,
  now: Project['manifest'],
  known: string,
): Promise<ProjectResult<FreeSchemaFile>> {
  const others = [...now.schemas, ...project.manifest.schemas].filter((e) => e.id !== schema.id);

  return freeFileFor(
    { adapter, dir: project.dir },
    { previous: known, schemas: others, schemaId: schema.id },
  );
}

function ownEntryOf(save: SchemaSave, { recordOnly, seen, moved }: SaveTarget): ManifestOwnEntry {
  const { id } = save.schema;

  // the entry alone takes no `moved`: its repeat would remove the file of the first run, not written by this save
  if (recordOnly) {
    return { id, sets: ['name', 'updatedAt'], fileAlone: true };
  }

  return {
    id,
    sets: ['name', 'updatedAt'],
    fileAlone: true,
    moved: (wrote) => {
      save.movedAway = true;

      return moved(wrote);
    },
    seen,
  };
}

/** `onTaken`: the path went to another schema between the two reads of `project.json`. */
async function retakeName(
  save: SchemaSave,
  { known, recordOnly, path }: RetakenTarget,
  fresh: Project['manifest'],
): Promise<ProjectResult<string>> {
  const { adapter, project, schema } = save;

  save.lost = true;
  const free = await freeFileOf(save, fresh, known);

  if (!free.ok) {
    return free;
  }

  const freePath = adapter.join(project.dir, free.value.file);
  const moved = await writeSchema(adapter, freePath, schema);

  if (!moved.ok) {
    return moved;
  }

  if (recordOnly) {
    save.wrote = true;
  } else {
    await removeIfOwnedBy(adapter, path, { key: 'id', schemaId: schema.id });
  }

  return ok(free.value.file);
}
