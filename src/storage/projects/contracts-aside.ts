import type { StorageAdapter } from '../../common/types/storage/adapter';
import type {
  AsideMarks,
  AsideTarget,
  ContractsWriteOptions,
  ContractsWritePlace,
} from '../../common/types/storage/contracts';
import type { ClockOptions, Project, ProjectResult } from '../../common/types/storage/project';
import { SCHEMA_OWNER } from '../../common/constants/storage/schema-owner';
import {
  SCHEMA_EXTENSION,
  asideName,
  contractsFileOf,
  isAsideTailKey,
  keysOf,
  nameToRestore,
  ownerTitle,
  pathKey,
} from './contracts-sweep';
import { timestamp } from './manifest';
import { attempt, ok } from './result';

/**
 * Copies `bytes` (as read, parsed or not) to a free copy name; the copy is the only thing this does. The path
 * `reuse` names is returned as it is, nothing is written, when it is a copy of this file (`isAsideOf`) that already
 * holds these very bytes; any other path is neither read nor written.
 */
export async function writeAside(
  adapter: StorageAdapter,
  project: Project,
  file: string,
  bytes: Uint8Array,
  options: ContractsWriteOptions | undefined,
): Promise<ProjectResult<string>> {
  const reuse = options?.reuseAside;

  if (
    reuse &&
    isAsideOf(adapter, project, file, reuse) &&
    (await holdsBytes(adapter, reuse, bytes))
  ) {
    return ok(reuse);
  }

  const asidePath = await freeAsidePath(adapter, project, file, options);

  if (!asidePath.ok) {
    return asidePath;
  }

  const written = await attempt(asidePath.value, () => adapter.writeBytes(asidePath.value, bytes));

  return written.ok ? ok(asidePath.value) : written;
}

/** Path of a copy next to the contracts file that does not exist yet: `-2`, `-3`, ... on a clash (without case). */
async function freeAsidePath(
  adapter: StorageAdapter,
  project: Project,
  file: string,
  options: ClockOptions | undefined,
): Promise<ProjectResult<string>> {
  const { dir, stem } = asideTarget(adapter, project, file);
  const listed = await attempt(dir, () => adapter.list(dir));

  if (!listed.ok) {
    return listed;
  }

  const taken = new Set(listed.value.map((entry) => pathKey(entry.name)));
  const stamp = compactStamp(timestamp(options));

  for (let n = 1; ; n += 1) {
    const candidate = asideName(stem, stamp, n);

    if (!taken.has(pathKey(candidate))) {
      return ok(adapter.join(dir, candidate));
    }
  }
}

/**
 * Whether `path` is a copy of the contracts file `file`: in its folder and named `<stem>.<stamp>[-n].bak.json`
 * (the names `freeAsidePath` makes, by the rule of `asideName`), compared without case as `pathKey` does.
 */
function isAsideOf(adapter: StorageAdapter, project: Project, file: string, path: string): boolean {
  const { dir, stem } = asideTarget(adapter, project, file);
  const name = path.slice(path.lastIndexOf('/') + 1);

  if (adapter.join(dir, name) !== path) {
    return false;
  }

  const prefix = pathKey(`${stem}.`);
  const key = pathKey(name);

  return key.startsWith(prefix) && isAsideTailKey(key.slice(prefix.length));
}

/** Where the copies of the contracts file `file` lie (the folder of the file) and the stem of their names. */
function asideTarget(adapter: StorageAdapter, project: Project, file: string): AsideTarget {
  const segments = file.split('/');
  const name = segments.pop()!;

  return {
    dir: adapter.join(project.dir, ...segments),
    stem: name.slice(0, -SCHEMA_EXTENSION.length),
  };
}

/** Whether the file at `path` is there and holds exactly `bytes`; a file that cannot be read is not the same. */
export async function holdsBytes(
  adapter: StorageAdapter,
  path: string,
  bytes: Uint8Array,
): Promise<boolean> {
  const read = await attempt(path, () => adapter.readBytes(path));

  return (
    read.ok && read.value.length === bytes.length && read.value.every((b, i) => b === bytes[i])
  );
}

/** `ForeignFileOwner` of the bytes copied from `place`; nothing for a file of this schema, readable or not. */
export function otherFile(
  place: ContractsWritePlace,
  schemaId: string,
  bytes: Uint8Array,
): AsideMarks {
  const { schemaId: ownerId } = keysOf(bytes);

  if (ownerId === schemaId) {
    return {};
  }

  const entry = place.live.find((e) => e.id === ownerId);

  if (entry === undefined) {
    return { other: SCHEMA_OWNER.unknown };
  }

  const file = nameToRestore(contractsFileOf(entry.file), place.file);

  return { other: { owner: ownerTitle(entry), file } };
}

/** `20261218T102030Z` from an ISO instant. */
function compactStamp(iso: string): string {
  return iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}
