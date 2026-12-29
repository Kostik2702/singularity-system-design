/** The step at which an export failed. */
export const EXPORT_STAGE = {
  read: 'read',
  write: 'write',
  render: 'render',
  load: 'load',
} as const;
