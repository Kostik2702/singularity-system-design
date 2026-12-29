/** The content of a schema file that was refused, and the schema it was read for. */
export interface RefusedFile {
  readonly content: Uint8Array;
  readonly schemaId: string;
}
