import type { ContractFormKey } from '../../common/types/model/contracts/contract';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { HTTP_METHOD } from '../../common/constants/model/http-method';
import { GRPC_CALL } from '../../common/constants/model/grpc-call';
import { DATA_OPERATION } from '../../common/constants/model/data-operation';

export const CONTRACT_FORM_KEYS: readonly ContractFormKey[] = [
  EDGE_TYPE.http,
  EDGE_TYPE.websocket,
  EDGE_TYPE.grpc,
  EDGE_TYPE.async,
  EDGE_TYPE.data,
  EDGE_TYPE.generic,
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
  HTTP_METHOD.GET,
  HTTP_METHOD.POST,
  HTTP_METHOD.PUT,
  HTTP_METHOD.PATCH,
  HTTP_METHOD.DELETE,
  HTTP_METHOD.HEAD,
  HTTP_METHOD.OPTIONS,
];

export const GRPC_CALLS: readonly string[] = [
  GRPC_CALL.unary,
  GRPC_CALL.serverStreaming,
  GRPC_CALL.clientStreaming,
  GRPC_CALL.bidiStreaming,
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

export const DATA_OPERATIONS: readonly string[] = [
  DATA_OPERATION.read,
  DATA_OPERATION.create,
  DATA_OPERATION.update,
  DATA_OPERATION.upsert,
  DATA_OPERATION.delete,
];

// Write order of a contract: the common keys, then the keys of the form; unknown keys go after them
// by code units. Each tuple equals the key set of the Zod schema it describes (keys.test.ts).

export const CONTRACT_COMMON_KEYS = [
  'id',
  'form',
  'title',
  'description',
  'responsibility',
] as const;

export const CONTRACT_FORM_WRITE_KEYS: Readonly<Record<ContractFormKey, readonly string[]>> = {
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
