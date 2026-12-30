// The refusal of a write as the storage throws it: an Error with the marks the writer reads.
export interface FailureMarks {
  hasWrittenContracts?: boolean;
  isForeignProject?: boolean;
  isSchemaLost?: boolean;
  isSchemaWritten?: boolean;
}

export class WriteFailure extends Error {
  declare hasWrittenContracts?: boolean;
  declare isForeignProject?: boolean;
  declare isSchemaLost?: boolean;
  declare isSchemaWritten?: boolean;

  constructor(message: string | undefined, marks: FailureMarks) {
    super(message);
    Object.assign(this, marks);
  }
}
