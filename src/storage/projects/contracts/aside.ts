import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  AsideMarks,
  AsideSource,
  AsideTarget,
  ContractsWriteOptions,
  ContractsWritePlace,
} from '@/common/types/storage/projects/contracts/contracts';
import type { ClockOptions, ProjectResult } from '@/common/types/storage/projects/project';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import { SCHEMA_OWNER } from '@/common/constants/storage/schema-owner';
import { timestamp } from '@/storage/projects/manifest/manifest';
import { attempt, ok } from '@/storage/projects/result';
import {
  SCHEMA_EXTENSION,
  asideName,
  contractsFileOf,
  isAsideTailKey,
  keysOf,
  nameToRestore,
  ownerTitle,
  pathKey,
} from './sweep';

/**
 * Copies `bytes` (as read, parsed or not) to a free copy name; the copy is the only thing this does. The path
 * `reuse` names is returned as it is, nothing is written, when it is a copy of this file (`isAsideOf`) that already
 * holds these very bytes; any other path is neither read nor written.
 */
export async function writeAside(
  at: ProjectInStorage,
  { file, bytes }: AsideSource,
  options: ContractsWriteOptions | undefined,
): Promise<ProjectResult<string>> {
  const { adapter } = at;
  const reuse = options?.reuseAside;

  if (reuse && isAsideOf(at, file, reuse)) {
    const isSameCopy = await holdsBytes(adapter, reuse, bytes);

    if (isSameCopy) {
      return ok(reuse);
    }
  }

  const asidePath = await freeAsidePath(at, file, options);

  if (!asidePath.ok) {
    return asidePath;
  }

  const written = await attempt(asidePath.value, () => adapter.writeBytes(asidePath.value, bytes));

  return written.ok ? ok(asidePath.value) : written;
}

/** Path of a copy next to the contracts file that does not exist yet: `-2`, `-3`, ... on a clash (without case). */
async function freeAsidePath(
  at: ProjectInStorage,
  file: string,
  options: ClockOptions | undefined,
): Promise<ProjectResult<string>> {
  const { adapter } = at;
  const { dir, stem } = asideTarget(at, file);
  const listed = await attempt(dir, () => adapter.list(dir));

  if (!listed.ok) {
    return listed;
  }

  const taken = new Set(listed.value.map((entry) => pathKey(entry.name)));
  const stamp = compactStamp(timestamp(options));

  for (let ordinal = 1; ; ordinal += 1) {
    const candidate = asideName(stem, stamp, ordinal);

    if (!taken.has(pathKey(candidate))) {
      return ok(adapter.join(dir, candidate));
    }
  }
}

/**
 * Whether `path` is a copy of the contracts file `file`: in its folder and named `<stem>.<stamp>[-n].bak.json`
 * (the names `freeAsidePath` makes, by the rule of `asideName`), compared without case as `pathKey` does.
 */
function isAsideOf(at: ProjectInStorage, file: string, path: string): boolean {
  const { adapter } = at;
  const { dir, stem } = asideTarget(at, file);
  const name = path.slice(path.lastIndexOf('/') + 1);

  if (adapter.join(dir, name) !== path) {
    return false;
  }

  const prefix = pathKey(`${stem}.`);
  const key = pathKey(name);

  return key.startsWith(prefix) && isAsideTailKey(key.slice(prefix.length));
}

function asideTarget({ adapter, project }: ProjectInStorage, file: string): AsideTarget {
  const segments = file.split('/').slice(0, -1);
  const name = file.slice(file.lastIndexOf('/') + 1);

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

  return read.ok && isSameBytes(read.value, bytes);
}

export function isSameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((byte, i) => byte === right[i]);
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

  const entry = place.live.find((candidate) => candidate.id === ownerId);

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
