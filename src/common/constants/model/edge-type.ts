/** The types of an edge; the form of its contracts has the same key. */
export const EDGE_TYPE = {
  http: 'http',
  websocket: 'websocket',
  grpc: 'grpc',
  async: 'async',
  data: 'data',
  generic: 'generic',
} as const;
