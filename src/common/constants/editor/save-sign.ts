/** The signs of what a write did. */
export const SAVE_SIGN = {
  schemaWritten: 'schemaWritten',
  schemaMoved: 'schemaMoved',
  contractsWritten: 'contractsWritten',
  sheetKept: 'sheetKept',
  schemaLost: 'schemaLost',
  foreignProject: 'foreignProject',
  schemaReturned: 'schemaReturned',
} as const;
