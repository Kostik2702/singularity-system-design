import type { ContractFormKey } from '../../common/types/model/contracts/contract';

export const CONTRACT_FORM_KEYS: readonly ContractFormKey[] = [
  'http',
  'websocket',
  'grpc',
  'async',
  'data',
  'generic',
];

export const FIELD_TYPES = [
  'string',
  'integer',
  'number',
  'boolean',
  'object',
  'array',
  'any',
] as const;

export const HTTP_METHODS: readonly string[] = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
];

export const GRPC_CALLS: readonly string[] = [
  'unary',
  'server-streaming',
  'client-streaming',
  'bidi-streaming',
];

/** The 16 gRPC status codes without OK, in the order of their numeric codes (1…16). */
export const GRPC_STATUSES: readonly string[] = [
  'CANCELLED',
  'UNKNOWN',
  'INVALID_ARGUMENT',
  'DEADLINE_EXCEEDED',
  'NOT_FOUND',
  'ALREADY_EXISTS',
  'PERMISSION_DENIED',
  'RESOURCE_EXHAUSTED',
  'FAILED_PRECONDITION',
  'ABORTED',
  'OUT_OF_RANGE',
  'UNIMPLEMENTED',
  'INTERNAL',
  'UNAVAILABLE',
  'DATA_LOSS',
  'UNAUTHENTICATED',
];

export const DATA_OPERATIONS: readonly string[] = ['read', 'create', 'update', 'upsert', 'delete'];

// Write order of a contract: the common keys, then the keys of the form; unknown keys go after them
// by code units. Each tuple equals the key set of the Zod schema it describes (keys.test.ts).

export const CONTRACT_COMMON_KEYS = [
  'id',
  'form',
  'title',
  'description',
  'responsibility',
] as const;

export const CONTRACT_FORM_WRITE_KEYS: { readonly [K in ContractFormKey]: readonly string[] } = {
  http: [
    ...CONTRACT_COMMON_KEYS,
    'method',
    'path',
    'pathParams',
    'query',
    'headers',
    'contentType',
    'body',
    'example',
    'responses',
  ],
  grpc: [
    ...CONTRACT_COMMON_KEYS,
    'service',
    'method',
    'call',
    'metadata',
    'request',
    'response',
    'errors',
  ],
  websocket: [...CONTRACT_COMMON_KEYS, 'path', 'message', 'replies', 'errors'],
  async: [
    ...CONTRACT_COMMON_KEYS,
    'name',
    'channel',
    'direction',
    'headers',
    'payload',
    'example',
    'errors',
  ],
  data: [
    ...CONTRACT_COMMON_KEYS,
    'operation',
    'object',
    'condition',
    'conditionText',
    'data',
    'result',
    'example',
    'errors',
    'consistency',
  ],
  generic: [
    ...CONTRACT_COMMON_KEYS,
    'operation',
    'input',
    'inputExample',
    'output',
    'outputExample',
    'errors',
  ],
};

export const CONTRACT_PART_KEYS = {
  field: ['id', 'name', 'type', 'required', 'description'],
  code: ['id', 'code', 'description'],
  httpResponse: ['id', 'status', 'description', 'headers', 'body', 'example'],
  grpcPart: ['message', 'fields', 'example'],
  grpcError: ['id', 'status', 'description'],
  wsMessage: ['name', 'direction', 'fields', 'example'],
  wsReply: ['id', 'name', 'direction', 'when', 'fields', 'example'],
  responsibility: ['from', 'to'],
} as const satisfies Record<string, readonly string[]>;
