/** A contract form has the same key as its edge type. */
export const EDGE_TYPE = {
  http: 'http',
  websocket: 'websocket',
  grpc: 'grpc',
  async: 'async',
  data: 'data',
  generic: 'generic',
} as const;
