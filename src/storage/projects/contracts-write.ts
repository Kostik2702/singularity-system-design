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
import type { ContractsCall, ContractsRun } from '../../common/types/storage/contracts-write';
import type { ProjectError } from '../../common/types/storage/project';
import type { SchemaInStorage } from '../../common/types/storage/project-place';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { lostBy, placeOf } from './contracts-place';
import { contractsFileOf, removeIfOwnedBy, stillHolds } from './contracts-sweep';
import { repeatIfMoved, timestamp, touched, writeChangedManifest } from './manifest';
import { fail } from './result';
import { isSchemaPath, requireEntry } from './schema-path';
import { enqueueWrite } from './write-queue';

/**
 * A write of C in the write queue of the project, run once more when the file `project.json` names for the schema
 * changes under it, the entry goes with that file, or the contracts written are gone before their entry comes back
 * (`repeatIfMoved`, FR-22). The copy told is the first one made. A repeat that fails says `repeated`; after a move it
 * did not get past, `written` is what `holds` says of the contracts file of the last one noticed, nothing outside
 * `schemas/` being read.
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

    // the reason goes with the copy that is told
    const { aside, dropped, other } = copyOf(first).aside === null ? copyOf(result) : copyOf(first);

    if (result.ok) {
      return { ...result, value: { ...result.value, aside, dropped, other } };
    }

    const { move } = trail;
    // nothing is asked of a folder that holds another project by now
    let { written } = result;

    if (move && result.error.code !== PROJECT_ERROR.projectMismatch) {
      written = isSchemaPath(move.file);

      if (written) {
        const contracts = adapter.join(dir, ...contractsFileOf(move.file).split('/'));

        written = await holds(adapter, contracts, move.text);
      }
    }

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
  { adapter, project, schemaId, options }: ContractsCall,
  { place, onMoved, trail }: ContractsRun,
  text: string,
): Promise<SchemaStamp> {
  const now = timestamp(options);
  const schemas = project.manifest.schemas.map((entry) =>
    entry.id === schemaId ? { ...entry, file: place.schemaFile, updatedAt: now } : entry,
  );
  const next = touched(project, { schemas }, now);
  let written = true;

  // this pass has written the file: what an earlier one saw says nothing about it
  trail.move = undefined;
  const stamped = await writeChangedManifest({ adapter, dir: project.dir }, next, {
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
      written = await removeIfOwnedBy(adapter, place.path, { key: 'schemaId', schemaId });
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
