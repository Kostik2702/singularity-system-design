/** The codes of the errors found while a schema is parsed: `ModelErrorCode`. */
export const MODEL_ERROR = {
  invalidShape: 'invalid_shape',
  duplicateId: 'duplicate_id',
  duplicateFile: 'duplicate_file',
  danglingEdge: 'dangling_edge',
  reservedId: 'reserved_id',
  reservedKey: 'reserved_key',
} as const;
