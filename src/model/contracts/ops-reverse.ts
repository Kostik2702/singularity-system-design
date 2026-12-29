import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type {
  ContractsDraft,
  ReverseEdgeContractsArgs,
} from '../../common/types/model/contracts/operations';
import type { SchemaGraph } from '../../common/types/model/contracts/selection';
import type { RawRecord } from '../../common/types/shared/raw-record';
import { isRawRecord } from '../raw-record';
import { MODEL_OP_ERROR } from '../../common/constants/model/model-op-error';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { MESSAGE_DIRECTION } from '../../common/constants/model/message-direction';
import { ModelError } from '../ops/errors';
import { CONTRACT_FORM_KEYS } from './keys';
import { assertEdge, listOf } from './ops-lookup';

const KNOWN_FORMS: ReadonlySet<string> = new Set(CONTRACT_FORM_KEYS);

/**
 * FR-138 (3.5): every contract of the edge turns with the arrow: `responsibility.from` ↔ `to`; a WebSocket also
 * `message.direction` and `replies[].direction`; an Async message `direction`. Nothing else is written, so the
 * shared content of a queue message and the role of a copy (direction against the swapped ends) stay as they were.
 * An edge without contracts is not an error. Checks: not_found, invalid_id, then unknown_form: a contract of a form
 * the app does not know (FR-95), and an entry without a string `form` (not an object, no `form`), refuses the whole
 * step: its direction is unknown and the rest would turn the edge half way (Q2). A contract of a known form that
 * does not pass its schema is not refused: the keys that are there turn, the others are left, and a value that is
 * not a direction stays.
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

/** Every contract of the edge is looked at before the first one is turned. */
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

/** forward ↔ backward; any other value (a damaged contract) stays as it is. */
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

/** `from` ↔ `to` of the responsibility; a key that is not there stays not there (`{to}` becomes `{from}`). */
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

/** The other side of the responsibility for `from` and `to`; any other key stays itself. */
function oppositeSide(key: string): string {
  if (key === 'from') {
    return 'to';
  }

  if (key === 'to') {
    return 'from';
  }

  return key;
}
