/** The codes of the errors of a project: `ProjectErrorCode` and `ContractsErrorCode`. */
export const PROJECT_ERROR = {
  newerVersion: 'newer_version',
  io: 'io',
  corrupt: 'corrupt',
  manifestUnreadable: 'manifest_unreadable',
  contractsPathConflict: 'contracts_path_conflict',
  schemaMismatch: 'schema_mismatch',
  projectMismatch: 'project_mismatch',
  schemaNotFound: 'schema_not_found',
  unsafePath: 'unsafe_path',
  notFound: 'not_found',
  invalidName: 'invalid_name',
} as const;
