import type {
  FreeFileQuery,
  FreeSchemaFile,
} from '@/common/types/storage/projects/contracts/sweep';
import type { ProjectResult } from '@/common/types/storage/projects/project';
import type { ProjectPlace } from '@/common/types/storage/projects/project-place';
import { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import { attempt, ok } from '@/storage/projects/result';
import { SCHEMAS_DIR } from '@/storage/projects/schema/schema-path';
import { heldBySchema, stemsNotHeld } from './held-names';
import { CONTRACTS_SUFFIX, SCHEMA_EXTENSION, contractsFileOf, pathKey, stemOf } from './names';
import { contractsLeaveName, ownerOfCandidate } from './owners';

/**
 * The first free name after `previous` in `schemas/`: no entry holds it, and no file of another or
 * unknown owner lies there. See docs/code/storage.md
 */
export async function nextFreeFile(
  place: ProjectPlace,
  { previous, schemas, schemaId }: FreeFileQuery,
): Promise<ProjectResult<string>> {
  const { adapter, dir } = place;
  const schemasDir = adapter.join(dir, SCHEMAS_DIR);
  const listed = await attempt(schemasDir, () => adapter.list(schemasDir));

  if (!listed.ok) {
    return listed;
  }

  const onDisk = new Set(listed.value.map((entry) => pathKey(entry.name)));
  const base = stemOf(previous);
  const stems = stemsNotHeld(base, schemas, [base]);

  for (;;) {
    const stem = stems.next().value;
    const file = `${SCHEMAS_DIR}/${stem}${SCHEMA_EXTENSION}`;

    if (onDisk.has(pathKey(`${stem}${SCHEMA_EXTENSION}`))) {
      const owner = await ownerOfCandidate(place, file, schemaId);

      if (!owner.ok) {
        return owner;
      }

      if (owner.value.kind === SCHEMA_OWNER.own) {
        return ok(file);
      }

      continue;
    }

    if (!onDisk.has(pathKey(`${stem}${CONTRACTS_SUFFIX}`))) {
      return ok(file);
    }

    const contracts = adapter.join(dir, contractsFileOf(file));
    const isLeft = await contractsLeaveName(adapter, contracts, schemaId);

    if (isLeft) {
      return ok(file);
    }
  }
}

/**
 * The file of a schema whose entry is gone or whose path was given away: `previous` while it is
 * free, else `nextFreeFile`. `isOwn`: it is `previous`, with the schema's own file there.
 * See docs/code/storage.md
 */
export async function freeFileFor(
  place: ProjectPlace,
  query: FreeFileQuery,
): Promise<ProjectResult<FreeSchemaFile>> {
  const { adapter, dir } = place;
  const { previous, schemas, schemaId } = query;
  const owner = await ownerOfCandidate(place, previous, schemaId);

  if (!owner.ok) {
    return owner;
  }

  const held = heldBySchema(schemas);

  if (!held(previous)) {
    if (owner.value.kind === SCHEMA_OWNER.own) {
      return ok({ file: previous, isOwn: true });
    }

    if (owner.value.kind === SCHEMA_OWNER.absent && !held(contractsFileOf(previous))) {
      const contracts = adapter.join(dir, contractsFileOf(previous));
      const isLeft = await contractsLeaveName(adapter, contracts, schemaId);

      if (isLeft) {
        return ok({ file: previous, isOwn: false });
      }
    }
  }

  const free = await nextFreeFile(place, query);

  return free.ok ? ok({ file: free.value, isOwn: false }) : free;
}
