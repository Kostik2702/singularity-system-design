// SSD-761: whether two spellings of a name are one file is a property of the file system under the temp folder, not of
// the platform: APFS folds case and Unicode forms, case-sensitive APFS only the forms, ext4 neither. The disk cases of
// ct06-* ask `foldsNames` for the exact pair they use and state an expectation for either answer.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { StorageAdapter } from '../../../src/common/types/storage/adapter';
import { StorageError } from '../../../src/storage/errors';

/** Writes a file named `a` and reads it as `b`, in a folder of its own inside `dir`: true when `b` opens that file. */
export async function foldsNames(
  adapter: StorageAdapter,
  dir: string,
  a: string,
  b: string,
): Promise<boolean> {
  const probe = adapter.join(dir, 'fold-probe');

  await adapter.mkdir(probe);

  try {
    await adapter.writeText(adapter.join(probe, a), a);

    return (await adapter.readText(adapter.join(probe, b))) === a;
  } catch (error) {
    if (error instanceof StorageError && error.code === 'not_found') {
      return false;
    }

    throw error;
  } finally {
    await adapter.remove(probe);
  }
}

/** Whether the volume of `dir` opens it under its name in upper case (`dir` must have a letter in its last part). */
async function ignoresCase(dir: string): Promise<boolean> {
  const upper = path.join(path.dirname(dir), path.basename(dir).toUpperCase());
  const [own, other] = await Promise.all([fs.stat(dir), fs.stat(upper).catch(() => null)]);

  return other !== null && own.dev === other.dev && own.ino === other.ino;
}

/**
 * The answer `foldsNames` has to give on the disk, found without it. On macOS with a volume that ignores case (the
 * default APFS) every pair of the ct06 cases is one name, so the answer is `true` and nothing can turn those cases into
 * the weaker "another file" ones. Elsewhere both names are written, and one directory entry means one name.
 */
export async function mustFold(dir: string, a: string, b: string): Promise<boolean> {
  if (process.platform === 'darwin' && (await ignoresCase(dir))) {
    return true;
  }

  const probe = await fs.mkdtemp(path.join(dir, 'fold-control-'));

  try {
    await fs.writeFile(path.join(probe, a), a);
    await fs.writeFile(path.join(probe, b), b);

    return (await fs.readdir(probe)).length === 1;
  } finally {
    await fs.rm(probe, { recursive: true, force: true });
  }
}
