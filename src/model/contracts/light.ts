// Лёгкая точка входа контрактов для первой загрузки (NFR-07): типы, ключи, оболочка, формат файла, счётчики,
// выборка. Операции, очередь, цепочка и обязательность (`./ops`, `./queue`, `./chain`, `./required`) — только
// из `./index`, который берут ленивые части и тесты: без `sideEffects: false` сборщик кладёт в начальный
// бандл всё, до чего есть статическое ребро, даже если значение никто не использует. Формы (Zod, чтение,
// описание, ход flow) — только из `./forms` (FR-124).
export type { ChainItem } from './chain';
export { formOfEdgeType } from './common';
export { syncContractCounts } from './counts';
export { ContractEnvelopeSchema } from './envelope';
export {
  EXACT_NUMBER_KEY,
  keepExactNumbers,
  markExactNumbers,
  ownMarkPath,
  unmarkExactNumbers,
} from './exact-number';
export {
  CONTRACTS_FILE_KEYS,
  CONTRACTS_FORMAT_VERSION,
  ContractsFileSchema,
  contractCount,
  contractsOf,
  emptyContractsFile,
  parseContractsFile,
  type ContractsFile,
} from './file';
export type { ContractPath } from './ops';
export { dropOrphans, holdsOrphans } from './orphans';
export type { QueueCopy, QueueKey, QueueMessageGroup, QueueRole } from './queue';
export type { PartKind } from './required';
export {
  contractEntry,
  selectionEdges,
  type ChainRefusal,
  type ContractEntry,
  type ContractSelection,
  type SchemaGraph,
} from './selection';
export {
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
export type {
  AsyncContract,
  CodeItem,
  Contract,
  ContractCommon,
  ContractField,
  ContractFormKey,
  DataContract,
  EdgeEndKey,
  GenericContract,
  GrpcContract,
  GrpcPart,
  HttpContract,
  HttpResponse,
  MessageDirection,
  WebSocketContract,
  WsMessage,
} from './types';
