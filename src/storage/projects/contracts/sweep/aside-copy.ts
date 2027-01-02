import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { AsideSource, AsideTarget } from '@/common/types/storage/projects/contracts/contracts';
import type { CopyOptions } from '@/common/types/storage/projects/contracts/sweep';
import type { ProjectResult } from '@/common/types/storage/projects/project';
import type { ProjectInStorage } from '@/common/types/storage/projects/project-place';
import { attempt, ok } from '@/storage/projects/result';
import { ASIDE_EXTENSION, isAsideTailKey, pathKey, stemOf } from './names';

/**
 * The one naming rule of a copy, `<stem>.<stamp>[-n].bak.json`: built here (`ordinal` = 1 is the first try, no number;
 * a clash counts from 2), recognised by `isAsideTailKey` for `isAsideOf` and `isReservedContractsName`. `stamp` is
 * `YYYYMMDDTHHmmssZ`.
 */
export function asideName(stem: string, stamp: string, ordinal: number): string {
  return `${stem}.${stamp}${ordinal === 1 ? '' : `-${ordinal}`}${ASIDE_EXTENSION}`;
}

/**
 * Copies `bytes` (as read, parsed or not) to a free copy name next to `file`; the copy is the only thing this does.
 * The path `reuse` names is returned as it is, nothing is written, when it is a copy of this file (`isAsideOf`) that
 * already holds these very bytes; any other path is neither read nor written.
 */
export async function writeCopy(
  at: ProjectInStorage,
  { file, bytes }: AsideSource,
  { madeAt, reuse }: CopyOptions,
): Promise<ProjectResult<string>> {
  const { adapter } = at;

  if (reuse && isAsideOf(at, file, reuse)) {
    const isSameCopy = await holdsBytes(adapter, reuse, bytes);

    if (isSameCopy) {
      return ok(reuse);
    }
  }

  const asidePath = await freeAsidePath(at, file, madeAt);

  if (!asidePath.ok) {
    return asidePath;
  }

  const written = await attempt(asidePath.value, () => adapter.writeBytes(asidePath.value, bytes));

  return written.ok ? ok(asidePath.value) : written;
}

/** Path of a copy next to `file` that does not exist yet: `-2`, `-3`, ... on a clash (without case). */
async function freeAsidePath(
  at: ProjectInStorage,
  file: string,
  madeAt: string,
): Promise<ProjectResult<string>> {
  const { adapter } = at;
  const { dir, stem } = asideTarget(at, file);
  const listed = await attempt(dir, () => adapter.list(dir));

  if (!listed.ok) {
    return listed;
  }

  const taken = new Set(listed.value.map((entry) => pathKey(entry.name)));
  const stamp = compactStamp(madeAt);

  for (let ordinal = 1; ; ordinal += 1) {
    const candidate = asideName(stem, stamp, ordinal);

    if (!taken.has(pathKey(candidate))) {
      return ok(adapter.join(dir, candidate));
    }
  }
}

/**
 * Whether `path` is a copy of `file`: in its folder and named `<stem>.<stamp>[-n].bak.json`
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

  return { dir: adapter.join(project.dir, ...segments), stem: stemOf(file) };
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

/** `20261218T102030Z` from an ISO instant. */
function compactStamp(iso: string): string {
  return iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}
