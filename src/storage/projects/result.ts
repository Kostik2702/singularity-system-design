import type { StorageAdapter } from '../adapter';
import { StorageError } from '../errors';
import type { FormatResult } from '../serialization';
import type { ProjectError, ProjectResult } from './types';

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
): Promise<ProjectResult<T>> {
  const read = await attempt(path, () => adapter.readText(path));
  if (!read.ok) return read;
  const parsed = parse(read.value);
  return parsed.ok ? ok(parsed.data) : fail(fromFormat(parsed, path));
}
