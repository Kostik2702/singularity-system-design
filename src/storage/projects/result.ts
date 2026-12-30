import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  FormatResult,
  FormatFailure,
} from '@/common/types/storage/serialization/format-error';
import type {
  ProjectError,
  ProjectResult,
  FileReadResult,
  ProjectFailure,
} from '@/common/types/storage/projects/project';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { STORAGE_ERROR } from '@/common/constants/storage/storage-error';
import { FORMAT_ERROR } from '@/common/constants/storage/format-error';
import { MODEL_WARNING } from '@/common/constants/model/model-warning';
import { StorageError } from '@/storage/errors';

export function ok<Value>(value: Value): ProjectResult<Value> {
  return { ok: true, value };
}

export function fail(error: ProjectError): ProjectFailure {
  return {
    ok: false,
    error,
  };
}

export function invalidName(path: string): ProjectError {
  return {
    code: PROJECT_ERROR.invalidName,
    path,
  };
}

function fromStorage(error: unknown, path: string): ProjectError {
  if (error instanceof StorageError) {
    const at = error.path ?? path;

    return error.code === STORAGE_ERROR.notFound
      ? { code: PROJECT_ERROR.notFound, path: at }
      : { code: PROJECT_ERROR.io, path: at, storageCode: error.code };
  }

  return { code: PROJECT_ERROR.io, path };
}

export function fromFormat(result: FormatFailure, path: string): ProjectError {
  const isNewer = result.errors.some((error) => error.code === FORMAT_ERROR.newerVersion);

  return {
    code: isNewer ? PROJECT_ERROR.newerVersion : PROJECT_ERROR.corrupt,
    path,
    formatErrors: result.errors,
  };
}

/** Runs one storage step; a StorageError becomes a `ProjectError`. */
export async function attempt<Value>(
  path: string,
  step: () => Promise<Value>,
): Promise<ProjectResult<Value>> {
  try {
    return ok(await step());
  } catch (error) {
    return fail(fromStorage(error, path));
  }
}

export async function readParsed<Value>(
  adapter: StorageAdapter,
  path: string,
  parse: (text: string) => FormatResult<Value>,
): Promise<FileReadResult<Value>> {
  const read = await attempt(path, () => adapter.readText(path));

  if (!read.ok) {
    return read;
  }

  const parsed = parse(read.value);

  if (!parsed.ok) {
    return fail(fromFormat(parsed, path));
  }

  const orphanLayout = parsed.warnings.filter(
    (warning) => warning.code === MODEL_WARNING.orphanLayout,
  ).length;

  return orphanLayout > 0 ? { ...ok(parsed.data), orphanLayout } : ok(parsed.data);
}
