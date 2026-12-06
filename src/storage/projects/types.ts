import type { ProjectFile } from '../../model';
import type { StorageErrorCode } from '../errors';
import type { FormatError } from '../serialization';

/** A project on disk: its folder and the parsed `project.json`. Operations return a new value, never mutate it. */
export interface Project {
  /** Folder of the project, built with `adapter.join`. */
  dir: string;
  manifest: ProjectFile;
}

/**
 * | code               | situation                                                                   |
 * | ------------------ | --------------------------------------------------------------------------- |
 * | `not_found`        | a folder or file the operation needs is missing (`path` says which)         |
 * | `corrupt`          | the file is not valid JSON or does not match the format (`formatErrors`)    |
 * | `newer_version`    | the file has a `formatVersion` newer than this build supports               |
 * | `io`               | any other storage failure (`storageCode` is the adapter's code)             |
 * | `invalid_name`     | the name is empty after trimming                                            |
 * | `schema_not_found` | no schema with this id in the project (`schemaId`)                          |
 * | `unsafe_path`      | the manifest names a schema file outside `schemas/` (`..`, absolute, `.`)   |
 */
export type ProjectErrorCode =
  | 'not_found'
  | 'corrupt'
  | 'newer_version'
  | 'io'
  | 'invalid_name'
  | 'schema_not_found'
  | 'unsafe_path';

export interface ProjectError {
  code: ProjectErrorCode;
  /** The file or folder the failure is about; the project folder for `invalid_name` and `schema_not_found`. */
  path: string;
  /** For `corrupt` and `newer_version`: what the format check reported. */
  formatErrors?: FormatError[];
  /** For `io`: the code of the underlying `StorageError`. */
  storageCode?: StorageErrorCode;
  /** For `schema_not_found`. */
  schemaId?: string;
}

export type ProjectResult<T> = { ok: true; value: T } | { ok: false; error: ProjectError };

/** One folder of the projects root: a project, or the reason it could not be read. */
export type ProjectListing =
  { dir: string; manifest: ProjectFile } | { dir: string; error: ProjectError };

/** Time source for `updatedAt` / `createdAt`; tests pass a fixed one. */
export interface ClockOptions {
  now?: () => Date;
}
