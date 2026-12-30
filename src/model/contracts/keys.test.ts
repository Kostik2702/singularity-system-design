import { describe, expect, it } from 'vitest';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import { EDGE_TYPE_KEYS } from '@/model/registry';
import { formOfEdgeType } from './common';
import {
  CONTRACT_COMMON_KEYS,
  CONTRACT_FORM_KEYS,
  CONTRACT_FORM_WRITE_KEYS,
  CONTRACT_PART_KEYS,
  DATA_OPERATIONS,
  FIELD_TYPES,
  GRPC_CALLS,
  GRPC_STATUSES,
  HTTP_METHODS,
} from './keys';
import { AsyncContractSchema } from './forms/async';
import { DataContractSchema } from './forms/data';
import { GenericContractSchema } from './forms/generic';
import { GrpcContractSchema } from './forms/grpc';
import { HttpContractSchema } from './forms/http';
import {
  CodeItemSchema,
  FieldSchema,
  GrpcErrorSchema,
  GrpcPartSchema,
  HttpResponseSchema,
  ResponsibilitySchema,
  WebSocketMessageSchema,
  WebSocketReplySchema,
} from './forms/parts';
import { WebSocketContractSchema } from './forms/websocket';

const FORM_SCHEMAS = {
  http: HttpContractSchema,
  websocket: WebSocketContractSchema,
  grpc: GrpcContractSchema,
  async: AsyncContractSchema,
  data: DataContractSchema,
  generic: GenericContractSchema,
} as const;

describe('CONTRACT_FORM_WRITE_KEYS', () => {
  it('lists the six forms', () => {
    expect([...CONTRACT_FORM_KEYS].sort()).toEqual(Object.keys(FORM_SCHEMAS).sort());
    expect(Object.keys(CONTRACT_FORM_WRITE_KEYS).sort()).toEqual([...CONTRACT_FORM_KEYS].sort());
  });

  it.each(CONTRACT_FORM_KEYS)(
    '%s: the tuple is the key set of the Zod schema, in its order',
    (form) => {
      const keys = Object.keys(FORM_SCHEMAS[form].shape);

      expect([...CONTRACT_FORM_WRITE_KEYS[form]].sort()).toEqual([...keys].sort());
      // the write order is the declared order: common keys first, then the keys of the form
      expect([...CONTRACT_FORM_WRITE_KEYS[form]]).toEqual(keys);
      expect(keys.slice(0, CONTRACT_COMMON_KEYS.length)).toEqual([...CONTRACT_COMMON_KEYS]);
    },
  );

  it('has no repeated key in any tuple', () => {
    for (const form of CONTRACT_FORM_KEYS) {
      const keys = CONTRACT_FORM_WRITE_KEYS[form];

      expect(new Set(keys).size, form).toBe(keys.length);
    }
  });
});

describe('CONTRACT_PART_KEYS', () => {
  const PART_SCHEMAS = {
    field: FieldSchema,
    code: CodeItemSchema,
    httpResponse: HttpResponseSchema,
    grpcPart: GrpcPartSchema,
    grpcError: GrpcErrorSchema,
    wsMessage: WebSocketMessageSchema,
    wsReply: WebSocketReplySchema,
    responsibility: ResponsibilitySchema,
  } as const;

  it('has a tuple for every part and nothing else', () => {
    expect(Object.keys(CONTRACT_PART_KEYS).sort()).toEqual(Object.keys(PART_SCHEMAS).sort());
  });

  it.each(Object.keys(PART_SCHEMAS) as (keyof typeof PART_SCHEMAS)[])(
    '%s: the tuple is the key set of the Zod schema, in its order',
    (part) => {
      const keys = Object.keys(PART_SCHEMAS[part].shape);

      expect([...CONTRACT_PART_KEYS[part]].sort()).toEqual([...keys].sort());
      expect([...CONTRACT_PART_KEYS[part]]).toEqual(keys);
    },
  );
});

describe('lists of values', () => {
  it('match the requirements (FR-37, FR-43, FR-49, FR-51, FR-63)', () => {
    expect([...FIELD_TYPES]).toEqual([
      'string',
      'integer',
      'number',
      'boolean',
      'object',
      'array',
      'any',
    ]);
    expect(HTTP_METHODS).toEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
    expect(GRPC_CALLS).toEqual(['unary', 'server-streaming', 'client-streaming', 'bidi-streaming']);
    expect(DATA_OPERATIONS).toEqual(['read', 'create', 'update', 'upsert', 'delete']);
    expect(GRPC_STATUSES).toHaveLength(16);
    expect(new Set(GRPC_STATUSES).size).toBe(16);
    expect(GRPC_STATUSES).not.toContain('OK');
    // the list goes by the numeric status codes: CANCELLED = 1 … UNAUTHENTICATED = 16
    expect(GRPC_STATUSES[0]).toBe('CANCELLED');
    expect(GRPC_STATUSES[4]).toBe('NOT_FOUND');
    expect(GRPC_STATUSES[15]).toBe('UNAUTHENTICATED');
  });
});

describe('formOfEdgeType', () => {
  it.each(EDGE_TYPE_KEYS)('%s edge takes the %s form', (type) => {
    expect(formOfEdgeType(type)).toBe(type satisfies ContractFormKey);
  });

  it('turns an unknown edge type into generic, as the registry does (FR-67)', () => {
    for (const type of ['soap', '', 'HTTP', 'constructor', 'toString', '__proto__']) {
      expect(formOfEdgeType(type), type).toBe('generic');
    }
  });
});
