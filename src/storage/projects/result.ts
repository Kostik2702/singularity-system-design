import type { StorageAdapter } from '../../common/types/storage/adapter';
import type { FormatResult } from '../../common/types/storage/format-error';
import type {
  ProjectError,
  ProjectResult,
  FileReadResult,
} from '../../common/types/storage/project';
import { StorageError } from '../errors';

export const ok = <T>(value: T): ProjectResult<T> => ({ ok: true, value });
export const fail = (error: ProjectError): { ok: false; error: ProjectError } => ({
  ok: false,
  error,
});

export const invalidName = (path: string): ProjectError => ({ code: 'invalid_name', path });

function fromStorage(error: unknown, path: string): ProjectError {
  if (error instanceof StorageError) {
    const at = error.path ?? path;

    return error.code === 'not_found'
      ? { code: 'not_found', path: at }
      : { code: 'io', path: at, storageCode: error.code };
  }

  return { code: 'io', path };
}

export function fromFormat<T>(
  result: Extract<FormatResult<T>, { ok: false }>,
  path: string,
): ProjectError {
  const newer = result.errors.some((error) => error.code === 'newer_version');

  return { code: newer ? 'newer_version' : 'corrupt', path, formatErrors: result.errors };
}

/** Runs one storage step; a StorageError becomes a `ProjectError`. */
export async function attempt<T>(path: string, step: () => Promise<T>): Promise<ProjectResult<T>> {
  try {
    return ok(await step());
  } catch (error) {
    return fail(fromStorage(error, path));
  }
}

export async function readParsed<T>(
  adapter: StorageAdapter,
  path: string,
  parse: (text: string) => FormatResult<T>,
): Promise<FileReadResult<T>> {
  const read = await attempt(path, () => adapter.readText(path));

  if (!read.ok) {
    return read;
  }

  const parsed = parse(read.value);

  if (!parsed.ok) {
    return fail(fromFormat(parsed, path));
  }

  const orphanLayout = parsed.warnings.filter((warning) => warning.code === 'orphan_layout').length;

  return orphanLayout > 0 ? { ...ok(parsed.data), orphanLayout } : ok(parsed.data);
}
