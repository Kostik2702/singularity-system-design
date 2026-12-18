import { z } from 'zod';
import { CONTRACTS_FORMAT_VERSION } from '../file';
import { AsyncContractSchema } from './async';
import { DataContractSchema } from './data';
import { GenericContractSchema } from './generic';
import { GrpcContractSchema } from './grpc';
import { HttpContractSchema } from './http';
import { WebSocketContractSchema } from './websocket';

const ContractUnionSchema = z.discriminatedUnion('form', [
  HttpContractSchema,
  WebSocketContractSchema,
  GrpcContractSchema,
  AsyncContractSchema,
  DataContractSchema,
  GenericContractSchema,
]);

/** Документный вариант файла контрактов для JSON Schema: оболочка заменена полным объединением форм. */
export const ContractDocSchema: z.ZodType = z.looseObject({
  formatVersion: z.literal(CONTRACTS_FORMAT_VERSION),
  schemaId: z.string().min(1),
  edges: z.record(z.string(), z.array(ContractUnionSchema)),
});
