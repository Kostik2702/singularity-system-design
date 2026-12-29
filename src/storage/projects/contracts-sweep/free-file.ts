import type { FreeFileQuery, FreeSchemaFile } from '@/common/types/storage/contracts-sweep';
import type { ProjectResult } from '@/common/types/storage/project';
import type { ProjectPlace } from '@/common/types/storage/project-place';
import { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import { attempt, ok } from '@/storage/projects/result';
import { SCHEMAS_DIR } from '@/storage/projects/schema-path';
import { heldBySchema, stemsNotHeld } from './held-names';
import { CONTRACTS_SUFFIX, SCHEMA_EXTENSION, contractsFileOf, pathKey, stemOf } from './names';
import { contractsLeaveName, ownerOfCandidate } from './owners';

/**
 * The first free name in `schemas/` after `previous` (`x-2.json`, `x-3.json`, ...) for a schema that exists already:
 * no entry of `schemas` holds it, and the file is the schema's own, or there is none and no contracts file of another
 * next to it. A file whose owner is another or cannot be told takes the name. A read failure of a schema file is the
 * error, and so is a file of this schema in a newer format: no further name is tried.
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
 * The file of a schema whose entry is gone from `project.json`, or whose path was given to another: `previous` while
 * it is free, else `nextFreeFile`. `own`: the answer is `previous` and the file there is the schema's own. `schemas`
 * are the other entries, of disk and of memory. `previous` is free when none of them holds that very path and the file
 * is the schema's own, or there is none, no entry holds its contracts path and no contracts file of another lies next
 * to it (G-54).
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
      return ok({ file: previous, own: true });
    }

    if (owner.value.kind === SCHEMA_OWNER.absent && !held(contractsFileOf(previous))) {
      const contracts = adapter.join(dir, contractsFileOf(previous));
      const isLeft = await contractsLeaveName(adapter, contracts, schemaId);

      if (isLeft) {
        return ok({ file: previous, own: false });
      }
    }
  }

  const free = await nextFreeFile(place, query);

  return free.ok ? ok({ file: free.value, own: false }) : free;
}
