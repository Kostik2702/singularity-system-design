import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { DiskFile } from '@/common/types/storage/projects/contracts/contracts';
import type { ProjectError, ProjectResult } from '@/common/types/storage/projects/project';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { parseContractsFile } from '@/storage/serialization';
import { attempt, fromFormat, ok } from '@/storage/projects/result';

/**
 * The file as bytes, or null when it is not there. The text is decoded the way `readText` does it (a leading BOM
 * dropped, bad sequences replaced), so parsing sees what it always saw; a copy is made of the bytes, never of the text.
 */
export async function readFileIfPresent(
  adapter: StorageAdapter,
  path: string,
): Promise<ProjectResult<DiskFile | null>> {
  const read = await attempt(path, () => adapter.readBytes(path));

  if (!read.ok) {
    return read.error.code === PROJECT_ERROR.notFound ? ok(null) : read;
  }

  return ok({ bytes: read.value, text: new TextDecoder().decode(read.value) });
}

/** `fileMark` of the storage; null, "unknown", also when it has no such method or the call fails. */
export async function askMark(adapter: StorageAdapter, path: string): Promise<string | null> {
  try {
    const mark = await adapter.fileMark?.(path);

    return mark ?? null;
  } catch {
    return null;
  }
}

/** An `io` of a step that only reads is marked so: "check the folder is writable" is not said of it. */
export function unread(error: ProjectError): ProjectError {
  return error.code === PROJECT_ERROR.io ? { ...error, isReading: true } : error;
}

/**
 * `newer_version` when the text is a file of a newer format: it is never replaced or copied over.
 */
export function newerVersion(
  parsed: ReturnType<typeof parseContractsFile>,
  path: string,
): ProjectError | null {
  if (parsed.ok) {
    return null;
  }

  const error = fromFormat(parsed, path);

  return error.code === PROJECT_ERROR.newerVersion ? error : null;
}
