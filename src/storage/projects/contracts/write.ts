import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  AsideMarks,
  ContractsWriteFailure,
  ContractsWritePlace,
  ContractsWriteResult,
  ContractsWriteValue,
  MoveTrail,
  SchemaStamp,
} from '@/common/types/storage/projects/contracts/contracts';
import type { MovedFileRefusal } from '@/common/types/storage/projects/manifest';
import type { ContractsCall, ContractsRun } from '@/common/types/storage/projects/contracts/write';
import type { ProjectError } from '@/common/types/storage/projects/project';
import type { SchemaInStorage } from '@/common/types/storage/projects/project-place';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import {
  repeatIfMoved,
  timestamp,
  touched,
  writeChangedManifest,
} from '@/storage/projects/manifest/manifest';
import { fail } from '@/storage/projects/result';
import { isSchemaPath, requireEntry } from '@/storage/projects/schema/schema-path';
import { enqueueWrite } from '@/storage/projects/write-queue';
import { lostBy, placeOf } from './place';
import { contractsFileOf, removeIfOwnedBy, stillHolds } from './sweep';

/**
 * A write in the project's queue, run once more when the schema's file changes under it or what was
 * written is gone before the entry comes back. See docs/code/storage.md
 */
export function writeContracts<Value extends ContractsWriteValue>(
  { adapter, project, schemaId }: SchemaInStorage,
  holds: (adapter: StorageAdapter, path: string, text: string) => Promise<boolean>,
  run: (moved: MovedFileRefusal, trail: MoveTrail) => Promise<ContractsWriteResult<Value>>,
): Promise<ContractsWriteResult<Value>> {
  const { dir } = project;

  return enqueueWrite(adapter, dir, async () => {
    const trail: MoveTrail = {};
    const { result, first } = await repeatIfMoved(
      { adapter, dir },
      { key: 'schemaId', schemaId },
      {
        run: (moved) => run(moved, trail),
        done: (answer) => (answer.ok ? answer.value.project : null),
      },
    );

    if (first === undefined) {
      return result;
    }

    // The reason goes with the copy that is told
    const { aside, hasDropped, other } =
      copyOf(first).aside === null ? copyOf(result) : copyOf(first);

    if (result.ok) {
      return { ...result, value: { ...result.value, aside, hasDropped, other } };
    }

    const { move } = trail;
    // Nothing is asked of a folder that holds another project by now
    let { isWritten } = result;

    if (move && result.error.code !== PROJECT_ERROR.projectMismatch) {
      isWritten = isSchemaPath(move.file);

      if (isWritten) {
        const contracts = adapter.join(dir, ...contractsFileOf(move.file).split('/'));

        isWritten = await holds(adapter, contracts, move.text);
      }
    }

    return { ...result, isWritten, aside, hasDropped, other, isRepeated: true };
  });
}

function copyOf(
  result: ContractsWriteResult<ContractsWriteValue>,
): Pick<ContractsWriteValue, 'aside' | 'hasDropped' | 'other'> {
  return result.ok ? result.value : result;
}

/**
 * Sets `updatedAt`. A path given to another schema by now removes the file just written; a lost
 * entry comes back only while that file is there. See docs/code/storage.md
 */
export async function stampSchema(
  { adapter, project, schemaId, options }: ContractsCall,
  { place, onMoved, trail }: ContractsRun,
  text: string,
): Promise<SchemaStamp> {
  const now = timestamp(options);
  const schemas = project.manifest.schemas.map((entry) =>
    entry.id === schemaId ? { ...entry, file: place.schemaFile, updatedAt: now } : entry,
  );
  const next = touched(project, { schemas }, now);
  let isWritten = true;

  // This pass has written the file: what an earlier one saw says nothing about it
  trail.move = undefined;
  const stamped = await writeChangedManifest({ adapter, dir: project.dir }, next, {
    own: {
      id: schemaId,
      sets: ['updatedAt'],
      moved: (wrote, named = place.schemaFile) => {
        isWritten = false;
        trail.move = { file: named, text };

        return onMoved(wrote);
      },
      hasSeenEntry: place.hasSeenEntry,
      stillThere: () => stillHolds(adapter, place.path, text),
    },
    onTaken: async (disk) => {
      isWritten = await removeIfOwnedBy(adapter, place.path, { key: 'schemaId', schemaId });
      const mine = requireEntry(schemas, schemaId);
      const manifest = { ...disk, schemas: [...disk.schemas, mine] };
      const clash = placeOf(adapter, { ...project, manifest }, schemaId);

      return fail(
        lostBy(
          clash.ok ? { code: PROJECT_ERROR.contractsPathConflict, path: place.path } : clash.error,
        ),
      );
    },
  });

  // Another project came between the two reads: the contracts are not taken for saved, whatever landed
  if (!stamped.ok && stamped.error.code === PROJECT_ERROR.projectMismatch) {
    isWritten = false;
  }

  return { stamped, isWritten };
}

export function notWritten(
  error: ProjectError,
  aside: string | null = null,
  why?: AsideMarks,
): ContractsWriteFailure {
  return { ok: false, error, isWritten: false, aside, ...why };
}

/** Whether `ownerId` is another schema of the project: its contracts are not replaced from this one. */
export function isOtherSchema(
  place: ContractsWritePlace,
  ownerId: string,
  schemaId: string,
): boolean {
  return ownerId !== schemaId && place.live.some((entry) => entry.id === ownerId);
}
