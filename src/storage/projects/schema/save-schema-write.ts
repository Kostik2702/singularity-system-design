import type { ManifestOwnEntry } from '@/common/types/storage/projects/manifest';
import type { Project, ProjectResult } from '@/common/types/storage/projects/project';
import type { FreeSchemaFile } from '@/common/types/storage/projects/contracts/sweep';
import type {
  RetakenTarget,
  SaveTarget,
  SchemaSave,
} from '@/common/types/storage/projects/schema/save-schema';
import { freeFileFor, removeIfOwnedBy } from '@/storage/projects/contracts/sweep';
import { timestamp, touched, writeChangedManifest } from '@/storage/projects/manifest/manifest';
import { ok } from '@/storage/projects/result';
import { writeSheet } from './sheet-write';

/** The schema file (unless only the entry is missing), then `project.json`. */
export async function writeTarget(
  save: SchemaSave,
  target: SaveTarget,
): Promise<ProjectResult<Project>> {
  const { adapter, project, schema } = save;
  const { index, file, isRecordOnly } = target;
  const path = adapter.join(project.dir, file);

  save.isKept = isRecordOnly;

  if (!isRecordOnly) {
    const written = await writeSheet(save, { file, bytes: target.lying });

    if (!written.ok) {
      return written;
    }

    save.hasWritten = true;
  }

  save.isFilled = target.isAbsent;
  save.isMovedAway = false;
  const now = timestamp(save.options);
  const schemas = project.manifest.schemas.map((entry, i) =>
    i === index ? { ...entry, file, name: schema.name, updatedAt: now } : entry,
  );
  const next = touched(project, { schemas }, now);

  const saved = await writeChangedManifest({ adapter, dir: project.dir }, next, {
    own: ownEntryOf(save, target),
    onTaken: (fresh) =>
      retakeName(save, { known: target.known, isRecordOnly: target.isRecordOnly, path }, fresh),
  });

  return saved;
}

export function freeFileOf(
  { adapter, project, schema }: SchemaSave,
  now: Project['manifest'],
  known: string,
): Promise<ProjectResult<FreeSchemaFile>> {
  const others = [...now.schemas, ...project.manifest.schemas].filter(
    (entry) => entry.id !== schema.id,
  );

  return freeFileFor(
    { adapter, dir: project.dir },
    { previous: known, schemas: others, schemaId: schema.id },
  );
}

function ownEntryOf(
  save: SchemaSave,
  { isRecordOnly, hasSeenEntry, moved }: SaveTarget,
): ManifestOwnEntry {
  const { id } = save.schema;

  // The entry alone takes no `moved`: its repeat would remove the file of the first run, not written by this save
  if (isRecordOnly) {
    return { id, sets: ['name', 'updatedAt'], isFileAlone: true };
  }

  return {
    id,
    sets: ['name', 'updatedAt'],
    isFileAlone: true,
    moved: (wrote) => {
      save.isMovedAway = true;

      return moved(wrote);
    },
    hasSeenEntry,
  };
}

/** `onTaken`: the path went to another schema between the two reads of `project.json`. */
async function retakeName(
  save: SchemaSave,
  { known, isRecordOnly, path }: RetakenTarget,
  fresh: Project['manifest'],
): Promise<ProjectResult<string>> {
  const { adapter, schema } = save;

  save.isLost = true;

  // The sheet written under the taken path is not where this schema now goes
  if (save.watch) {
    save.watch.isLaid = false;
  }

  const free = await freeFileOf(save, fresh, known);

  if (!free.ok) {
    return free;
  }

  const moved = await writeSheet(save, { file: free.value.file, bytes: free.value.lying });

  if (!moved.ok) {
    return moved;
  }

  if (isRecordOnly) {
    save.hasWritten = true;
  } else {
    await removeIfOwnedBy(adapter, path, { key: 'id', schemaId: schema.id });
  }

  return ok(free.value.file);
}
