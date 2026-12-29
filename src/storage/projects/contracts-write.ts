import type { StorageAdapter } from '../../common/types/storage/adapter';
import type {
  AsideMarks,
  ContractsWriteFailure,
  ContractsWritePlace,
  ContractsWriteResult,
  ContractsWriteValue,
  MoveTrail,
  SchemaStamp,
} from '../../common/types/storage/contracts';
import type { MovedFileRefusal } from '../../common/types/storage/manifest';
import type { ClockOptions, Project, ProjectError } from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { lostBy, placeOf } from './contracts-place';
import { contractsFileOf, removeIfOwnedBy, stillHolds } from './contracts-sweep';
import { repeatIfMoved, timestamp, touched, writeManifest } from './manifest';
import { fail } from './result';
import { isSchemaPath } from './schema-path';
import { enqueueWrite } from './write-queue';

/**
 * A write of C in the write queue of the project, run once more when the file `project.json` names for the schema
 * changes under it, the entry goes with that file, or the contracts written are gone before their entry comes back
 * (`repeatIfMoved`, FR-22). The copy told is the first one made. A repeat that fails says `repeated`; after a move it
 * did not get past, `written` is what `holds` says of the contracts file of the last one noticed, nothing outside
 * `schemas/` being read.
 */
export function writeContracts<T extends ContractsWriteValue>(
  adapter: StorageAdapter,
  dir: string,
  schemaId: string,
  holds: (adapter: StorageAdapter, path: string, text: string) => Promise<boolean>,
  run: (moved: MovedFileRefusal, trail: MoveTrail) => Promise<ContractsWriteResult<T>>,
): Promise<ContractsWriteResult<T>> {
  return enqueueWrite(adapter, dir, async () => {
    const trail: MoveTrail = {};
    const { result, first } = await repeatIfMoved(
      adapter,
      dir,
      'schemaId',
      schemaId,
      (moved) => run(moved, trail),
      (r) => (r.ok ? r.value.project : null),
    );

    if (first === undefined) {
      return result;
    }

    // the reason goes with the copy that is told
    const { aside, dropped, other } = copyOf(first).aside === null ? copyOf(result) : copyOf(first);

    if (result.ok) {
      return { ...result, value: { ...result.value, aside, dropped, other } };
    }

    const { move } = trail;
    // nothing is asked of a folder that holds another project by now
    const written =
      move && result.error.code !== PROJECT_ERROR.projectMismatch
        ? isSchemaPath(move.file) &&
          (await holds(
            adapter,
            adapter.join(dir, ...contractsFileOf(move.file).split('/')),
            move.text,
          ))
        : result.written;

    return { ...result, written, aside, dropped, other, repeated: true };
  });
}

function copyOf(
  result: ContractsWriteResult<ContractsWriteValue>,
): Pick<ContractsWriteValue, 'aside' | 'dropped' | 'other'> {
  return result.ok ? result.value : result;
}

/**
 * After a write of C: `updatedAt` of the schema's entry and of the project, as `saveSchema` does. When
 * `project.json` has given the path of the schema to another by now, the file just written is removed and the call is
 * refused (`contracts_path_conflict`, `schemaLost`). An entry that is gone comes back only while the file just written
 * (`text`) still lies there (`stillHolds`, FR-21); else it is `onMoved`, as for a path that changed. `written`: whether C
 * still lies on disk after a failure; false for both of the latter, the move noted in `trail` for `writeContracts`.
 */
export async function stampSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  place: ContractsWritePlace,
  text: string,
  options: ClockOptions | undefined,
  onMoved: MovedFileRefusal,
  trail: MoveTrail,
): Promise<SchemaStamp> {
  const now = timestamp(options);
  const schemas = project.manifest.schemas.map((entry) =>
    entry.id === schemaId ? { ...entry, file: place.schemaFile, updatedAt: now } : entry,
  );
  const next = touched(project, { schemas }, now);
  let written = true;

  // this pass has written the file: what an earlier one saw says nothing about it
  trail.move = undefined;
  const stamped = await writeManifest(adapter, project.dir, next, undefined, {
    own: {
      id: schemaId,
      sets: ['updatedAt'],
      moved: (wrote, named = place.schemaFile) => {
        written = false;
        trail.move = { file: named, text };

        return onMoved(wrote);
      },
      seen: place.seen,
      stillThere: () => stillHolds(adapter, place.path, text),
    },
    onTaken: async (disk) => {
      written = await removeIfOwnedBy(adapter, place.path, 'schemaId', schemaId);
      const mine = schemas.find((entry) => entry.id === schemaId)!;
      const manifest = { ...disk, schemas: [...disk.schemas, mine] };
      const clash = placeOf(adapter, { ...project, manifest }, schemaId);

      return fail(
        lostBy(
          clash.ok ? { code: PROJECT_ERROR.contractsPathConflict, path: place.path } : clash.error,
        ),
      );
    },
  });

  // another project came between the two reads: C is not taken for saved, whatever landed (SSD-799)
  if (!stamped.ok && stamped.error.code === PROJECT_ERROR.projectMismatch) {
    written = false;
  }

  return { stamped, written };
}

export function notWritten(
  error: ProjectError,
  aside: string | null = null,
  why?: AsideMarks,
): ContractsWriteFailure {
  return { ok: false, error, written: false, aside, ...why };
}

/** Whether `ownerId` is another schema of the project: its contracts are not replaced from this one. */
export function isOtherSchema(
  place: ContractsWritePlace,
  ownerId: string,
  schemaId: string,
): boolean {
  return ownerId !== schemaId && place.live.some((entry) => entry.id === ownerId);
}
