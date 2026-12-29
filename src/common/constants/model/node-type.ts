/** The types of a node. */
export const NODE_TYPE = {
  client: 'client',
  service: 'service',
  database: 'database',
  cache: 'cache',
  queue: 'queue',
  gateway: 'gateway',
  external: 'external',
  note: 'note',
} as const;
