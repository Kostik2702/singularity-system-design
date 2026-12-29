export type ModelIssueCode = ModelErrorCode | ModelWarningCode;

/** Machine-readable kind of a problem, so callers need not parse `message`. */
export type ModelErrorCode =
  | 'invalid_shape'
  | 'duplicate_id'
  | 'duplicate_file'
  | 'dangling_edge'
  | 'reserved_id'
  | 'reserved_key';

/** Codes of the problems that do not reject the file. */
export type ModelWarningCode = 'orphan_layout';

/** A problem at a place in the file. `path` is human-readable, e.g. `nodes[1].name`, `edges[0].to.node`. */
export interface ModelIssue<C extends ModelIssueCode = ModelIssueCode> {
  code: C;
  path: string;
  message: string;
  /** A reserved word in a section of a schema file; only `parseSchemaFile` sets it. */
  reserved?: ReservedWordPlace;
}

export interface ReservedWordPlace {
  section: 'nodes' | 'edges' | 'layout';
  word: string;
  /** Index of the node or edge; 0 in `layout`. */
  at: number;
}

export interface ReservedKeyIssue {
  issue: ModelIssue<ModelErrorCode>;
  at: PropertyKey[];
}

/** A value of the raw file still to be walked in the search for a reserved key, with the path to it. */
export interface PendingKeyWalk {
  value: unknown;
  path: PropertyKey[];
}

export type ParseResult<T> = ParseSuccess<T> | ParseFailure;

export interface ParseSuccess<T> {
  ok: true;
  data: T;
  warnings: ModelIssue<ModelWarningCode>[];
}

export interface ParseFailure {
  ok: false;
  errors: ModelIssue<ModelErrorCode>[];
}
