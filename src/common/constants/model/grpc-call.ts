/** The kinds of a gRPC call. */
export const GRPC_CALL = {
  unary: 'unary',
  serverStreaming: 'server-streaming',
  clientStreaming: 'client-streaming',
  bidiStreaming: 'bidi-streaming',
} as const;
