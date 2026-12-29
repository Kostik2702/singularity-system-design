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
  reserved?: {
    section: 'nodes' | 'edges' | 'layout';
    word: string;
    /** Index of the node or edge; 0 in `layout`. */
    at: number;
  };
}

export type ParseResult<T> =
  | { ok: true; data: T; warnings: ModelIssue<ModelWarningCode>[] }
  | { ok: false; errors: ModelIssue<ModelErrorCode>[] };
