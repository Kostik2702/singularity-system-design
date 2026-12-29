import type { ContractFormKey } from '../../../common/types/model/contracts/contract';
import type { UncheckedContract } from '../../../common/types/model/contracts/contract-read';
import type { ContractsFile } from '../../../common/types/model/contracts/contracts-file';
import type { JsonEmitter } from '../../../common/types/storage/serialize';
import {
  CONTRACTS_FILE_KEYS,
  CONTRACT_FORM_WRITE_KEYS,
  CONTRACT_PART_KEYS,
  unmarkExactNumbers,
} from '../../../model';
import { isKeyedObject } from '../keyed-object';
import { arrayOf, byCodeUnits, definedKeys, emitAny, emitMembers, record } from './emit';

// Contracts file. Same emitter, driven by the key tuples of the model (CONTRACT_FORM_WRITE_KEYS, CONTRACT_PART_KEYS).
// A contract that is not of a known form, or has a damaged part, is kept as `emitAny` writes it: nothing is dropped.
// The emitters know nothing of the marks of exact numbers: the text they make is unmarked, here as above.

const fields = arrayOf(record(CONTRACT_PART_KEYS.field));
const codes = arrayOf(record(CONTRACT_PART_KEYS.code));
const responsibility = record(CONTRACT_PART_KEYS.responsibility);
const grpcPart = record(CONTRACT_PART_KEYS.grpcPart, { fields });
const wsMessage = record(CONTRACT_PART_KEYS.wsMessage, { fields });

const formEmitters: Readonly<Record<ContractFormKey, JsonEmitter>> = {
  http: record(CONTRACT_FORM_WRITE_KEYS.http, {
    responsibility,
    pathParams: fields,
    query: fields,
    headers: fields,
    body: fields,
    responses: arrayOf(record(CONTRACT_PART_KEYS.httpResponse, { headers: fields, body: fields })),
  }),
  grpc: record(CONTRACT_FORM_WRITE_KEYS.grpc, {
    responsibility,
    metadata: fields,
    request: grpcPart,
    response: grpcPart,
    errors: arrayOf(record(CONTRACT_PART_KEYS.grpcError)),
  }),
  websocket: record(CONTRACT_FORM_WRITE_KEYS.websocket, {
    responsibility,
    message: wsMessage,
    replies: arrayOf(record(CONTRACT_PART_KEYS.wsReply, { fields })),
    errors: codes,
  }),
  async: record(CONTRACT_FORM_WRITE_KEYS.async, {
    responsibility,
    headers: fields,
    payload: fields,
    errors: codes,
  }),
  data: record(CONTRACT_FORM_WRITE_KEYS.data, {
    responsibility,
    condition: fields,
    data: fields,
    result: fields,
    errors: codes,
  }),
  generic: record(CONTRACT_FORM_WRITE_KEYS.generic, {
    responsibility,
    input: fields,
    output: fields,
    errors: codes,
  }),
};

function formEmitterOf(value: unknown): JsonEmitter {
  const form = isKeyedObject(value) ? (value as Pick<UncheckedContract, 'form'>).form : undefined;

  if (typeof form === 'string' && Object.hasOwn(formEmitters, form)) {
    return formEmitters[form as ContractFormKey];
  }

  return emitAny;
}

export function emitContract(value: unknown, depth: number): string {
  return formEmitterOf(value)(value, depth);
}

/** `edges` of a contracts file: entries by edge id in code-unit order, whatever the order of the schema's edges. */
function emitContractsByEdge(value: unknown, depth: number): string {
  if (!isKeyedObject(value)) {
    return emitAny(value, depth);
  }

  const keys = byCodeUnits(definedKeys(value));

  return emitMembers({ keys, source: value, emitterOf: () => arrayOf(emitContract) }, depth);
}

/** Canonical text of a contracts file, same conventions as `serializeSchema`; the bytes depend on the document only. */
export function serializeContracts(doc: ContractsFile): string {
  const file = record(CONTRACTS_FILE_KEYS, { edges: emitContractsByEdge });

  return `${unmarkExactNumbers(file(doc, 0))}\n`;
}
