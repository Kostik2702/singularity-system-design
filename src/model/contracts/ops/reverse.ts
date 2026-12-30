import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type {
  ContractsDraft,
  ReverseEdgeContractsArgs,
} from '@/common/types/model/contracts/operations';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { isRawRecord } from '@/model/raw-record';
import { MODEL_OP_ERROR } from '@/common/constants/model/model-op-error';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { ModelError } from '@/model/ops/errors';
import { CONTRACT_FORM_KEYS } from '@/model/contracts/keys';
import { assertEdge, listOf } from './lookup';

const KNOWN_FORMS: ReadonlySet<string> = new Set(CONTRACT_FORM_KEYS);

/**
 * Turns directions and responsibility with the arrow, not shared content. A contract of an unknown form
 * refuses the whole step, or the edge would turn half way. See docs/code/model.md.
 */
export function reverseEdgeContracts(
  file: ContractsFile,
  graph: SchemaGraph,
  args: ReverseEdgeContractsArgs,
): void {
  const draft = file as ContractsDraft;

  assertEdge(graph, args.edgeId);
  const list = listOf(draft, args.edgeId);

  if (list === undefined) {
    return;
  }

  assertKnownForms(list, args.edgeId);

  for (const contract of list) {
    if (isRawRecord(contract)) {
      turnContract(contract);
    }
  }
}

/** All are checked before the first one is turned. */
function assertKnownForms(list: readonly unknown[], edgeId: string): void {
  for (const contract of list) {
    const form = isRawRecord(contract) ? contract['form'] : undefined;

    if (typeof form !== 'string' || !KNOWN_FORMS.has(form)) {
      throw new ModelError(
        MODEL_OP_ERROR.unknownForm,
        `A contract of the form ${JSON.stringify(form)} on edge "${edgeId}" cannot be reversed`,
      );
    }
  }
}

function turnContract(contract: RawRecord): void {
  flipResponsibility(contract);

  if (contract['form'] === EDGE_TYPE.async) {
    flipDirection(contract);
  } else if (contract['form'] === EDGE_TYPE.websocket) {
    turnWebSocketMessages(contract);
  }
}

function turnWebSocketMessages(contract: RawRecord): void {
  flipDirection(contract['message']);
  const replies = contract['replies'];

  if (Array.isArray(replies)) {
    for (const reply of replies) {
      flipDirection(reply);
    }
  }
}

/** A value of a damaged contract stays as it is. */
function flipDirection(holder: unknown): void {
  if (!isRawRecord(holder)) {
    return;
  }

  const direction = holder['direction'];

  if (direction === MESSAGE_DIRECTION.forward) {
    holder['direction'] = MESSAGE_DIRECTION.backward;
  } else if (direction === MESSAGE_DIRECTION.backward) {
    holder['direction'] = MESSAGE_DIRECTION.forward;
  }
}

/** A key that is not there stays not there: `{to}` becomes `{from}`. */
function flipResponsibility(raw: RawRecord): void {
  const responsibility = raw['responsibility'];

  if (!isRawRecord(responsibility)) {
    return;
  }

  const hasFrom = Object.hasOwn(responsibility, 'from');
  const hasTo = Object.hasOwn(responsibility, 'to');

  if (hasFrom && hasTo) {
    const from = responsibility['from'];

    responsibility['from'] = responsibility['to'];
    responsibility['to'] = from;
  } else if (hasFrom || hasTo) {
    // Renamed in place: the other keys keep their order, so the second reversal gives the first text back.
    raw['responsibility'] = Object.fromEntries(
      Object.entries(responsibility).map(([key, value]) => [oppositeSide(key), value]),
    );
  }
}

function oppositeSide(key: string): string {
  if (key === 'from') {
    return 'to';
  }

  if (key === 'to') {
    return 'from';
  }

  return key;
}
