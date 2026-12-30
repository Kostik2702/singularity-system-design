import * as zod from 'zod/mini';
import { CONTRACTS_FORMAT_VERSION } from '@/model/contracts/file';
import { AsyncContractSchema } from './async';
import { DataContractSchema } from './data';
import { GenericContractSchema } from './generic';
import { GrpcContractSchema } from './grpc';
import { HttpContractSchema } from './http';
import { WebSocketContractSchema } from './websocket';

const ContractUnionSchema = zod.discriminatedUnion('form', [
  HttpContractSchema,
  WebSocketContractSchema,
  GrpcContractSchema,
  AsyncContractSchema,
  DataContractSchema,
  GenericContractSchema,
]);

/** The document variant for JSON Schema: the envelope is replaced by the full union of the forms. */
export const ContractDocSchema: zod.ZodMiniType = zod.looseObject({
  formatVersion: zod.literal(CONTRACTS_FORMAT_VERSION),
  schemaId: zod.string().check(zod.minLength(1)),
  edges: zod.record(zod.string(), zod.array(ContractUnionSchema)),
});
