import type {
  DetailItem,
  DetailSection,
  StepCaption,
  StepCaptions,
  ContractErrorEntryWithStatus,
  DetailBuilders,
  FieldNameParts,
  StepCaptionBuilders,
} from '@/common/types/features/contracts/detail-model';
import type { ContractListRow } from '@/common/types/features/contracts/rows';
import type { Translate } from '@/common/types/features/contracts/translate';
import type {
  Contract,
  ContractField,
  WebSocketMessage,
  WebSocketReply,
  MessageDirection,
} from '@/common/types/model/contracts/contract';
import type {
  ContractWarning,
  ContractWarningCode,
  ContractOfForm,
} from '@/common/types/model/contracts/contract-form';
import { DETAIL_ITEM_KIND } from '@/common/constants/features/contracts/detail-item-kind';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { CONTRACT_FLOW_TONE } from '@/common/constants/model/contracts/contract-flow-tone';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { CONTRACT_WARNING } from '@/common/constants/model/contracts/contract-warning';
import {
  byStatus,
  isErrorResponse,
  isFilledError,
  isFilledResponse,
  toneOf,
} from '@/model/contracts/forms';

function hasText(text: string | undefined): text is string {
  return text !== undefined && text.trim() !== '';
}

function fields(label: string, list: readonly ContractField[] | undefined): DetailItem[] {
  return list !== undefined && list.length > 0
    ? [{ kind: DETAIL_ITEM_KIND.fields, label, fields: list }]
    : [];
}

function example(caption: string, text: string | undefined): DetailItem[] {
  return hasText(text) ? [{ kind: DETAIL_ITEM_KIND.example, caption, text }] : [];
}

function text(label: string, value: string | undefined): DetailItem[] {
  return hasText(value)
    ? [{ kind: DETAIL_ITEM_KIND.text, label, text: value, isMonospace: false }]
    : [];
}

function monospaceText(label: string, value: string | undefined): DetailItem[] {
  return hasText(value)
    ? [{ kind: DETAIL_ITEM_KIND.text, label, text: value, isMonospace: true }]
    : [];
}

/** An address in a tag: it has no spaces to break at, so a long one breaks inside the tag. */
function address(label: string, value: string | undefined): DetailItem[] {
  return hasText(value)
    ? [{ kind: DETAIL_ITEM_KIND.text, label, text: value, isMonospace: true, shouldWrap: true }]
    : [];
}

/** An error is marked by `status` in gRPC and by `code` elsewhere; the other key is not read. */
function codes(
  contract: ContractOfForm<
    | typeof EDGE_TYPE.grpc
    | typeof EDGE_TYPE.websocket
    | typeof EDGE_TYPE.async
    | typeof EDGE_TYPE.data
    | typeof EDGE_TYPE.generic
  >,
): DetailItem[] {
  const key = contract.form === EDGE_TYPE.grpc ? 'status' : 'code';
  const list: readonly ContractErrorEntryWithStatus[] | undefined = contract.errors;
  const shown = (list ?? []).filter((error) => isFilledError(error, key));

  if (shown.length === 0) {
    return [];
  }

  const rows = shown.map((error) => ({
    key: error.id,
    code: error[key] ?? '',
    description: error.description ?? '',
  }));

  return [{ kind: DETAIL_ITEM_KIND.codes, rows }];
}

function section(key: string, title: string, items: readonly DetailItem[]): DetailSection[] {
  return items.length > 0 ? [{ key, title, items }] : [];
}

const BUILDERS: DetailBuilders = {
  http: (contract) => {
    const responses = byStatus(contract.responses ?? []).filter(isFilledResponse);
    const outcome = (response: (typeof responses)[number]): DetailItem => ({
      kind: DETAIL_ITEM_KIND.outcome,
      key: response.id,
      code: response.status === undefined ? '' : String(response.status),
      tone: response.status === undefined ? CONTRACT_FLOW_TONE.neutral : toneOf(response.status),
      description: response.description ?? '',
      items: [
        ...fields('block.headers', response.headers),
        ...fields('block.responseBody', response.body),
        ...example('example.response', response.example),
      ],
    });

    return [
      ...section('request', 'section.request', [
        ...monospaceText('form.contentType', contract.contentType),
        ...fields('block.pathParams', contract.pathParams),
        ...fields('block.query', contract.query),
        ...fields('block.headers', contract.headers),
        ...fields('block.requestBody', contract.body),
        ...example('example.request', contract.example),
      ]),
      ...section(
        'responses',
        'section.responses',
        responses.filter((response) => !isErrorResponse(response)).map(outcome),
      ),
      ...section('errors', 'section.errors', responses.filter(isErrorResponse).map(outcome)),
    ];
  },
  grpc: (contract) => [
    ...section('request', 'section.request', [
      ...address('form.service', contract.service),
      ...monospaceText('form.message', contract.request?.message),
      ...fields('block.metadata', contract.metadata),
      ...fields('block.fields', contract.request?.fields),
      ...example('example.request', contract.request?.example),
    ]),
    ...section('result', 'section.result', [
      ...monospaceText('form.message', contract.response?.message),
      ...fields('block.fields', contract.response?.fields),
      ...example('example.response', contract.response?.example),
    ]),
    ...section('errors', 'section.errors', codes(contract)),
  ],
  websocket: (contract) => {
    const message = (key: string, sent: WebSocketMessage, when?: string): DetailItem => ({
      kind: DETAIL_ITEM_KIND.outcome,
      key,
      code: sent.name,
      tone: CONTRACT_FLOW_TONE.neutral,
      direction: sent.direction,
      description: when ?? '',
      items: [...fields('block.fields', sent.fields), ...example('example.message', sent.example)],
    });

    return [
      ...section('messages', 'section.messages', [
        ...address('form.wsPath', contract.path),
        message('message', contract.message),
        ...(contract.replies ?? []).map((reply) => message(reply.id, reply, reply.when)),
      ]),
      ...section('errors', 'section.errors', codes(contract)),
    ];
  },
  async: (contract) => [
    ...section('message', 'section.message', [
      ...fields('block.headersAndKey', contract.headers),
      ...fields('block.payload', contract.payload),
      ...example('example.message', contract.example),
    ]),
    ...section('errors', 'section.processingErrors', codes(contract)),
  ],
  data: (data) => [
    ...section('operation', 'section.operation', [
      ...fields('block.condition', data.condition),
      ...text('form.conditionText', data.conditionText),
      ...fields('block.data', data.data),
    ]),
    ...section('result', 'section.result', [
      ...fields('block.result', data.result),
      ...example('example.generic', data.example),
    ]),
    ...section('errors', 'section.errors', codes(data)),
    ...section('consistency', 'section.consistency', text('section.consistency', data.consistency)),
  ],
  generic: (contract) => [
    ...section('input', 'section.input', [
      ...fields('block.input', contract.input),
      ...example('example.input', contract.inputExample),
    ]),
    ...section('result', 'section.result', [
      ...fields('block.output', contract.output),
      ...example('example.output', contract.outputExample),
    ]),
    ...section('errors', 'section.errors', codes(contract)),
  ],
};

const MAX_NAMES = 6;

function namesOf(list: readonly ContractField[] | undefined): string {
  const names = (list ?? []).map((field) => field.name.trim()).filter((label) => label !== '');
  const shown = names.slice(0, MAX_NAMES).join(', ');

  return names.length > MAX_NAMES ? `${shown} +${names.length - MAX_NAMES}` : shown;
}

function plain(text: string): StepCaption | null {
  return text === '' ? null : { key: null, text };
}

const NONE: StepCaptions = { request: null, forward: null, backward: null };

function replyCaption(
  replies: readonly WebSocketReply[] | undefined,
  direction: MessageDirection,
): StepCaption | null {
  const notes = (replies ?? [])
    .filter((reply) => reply.direction === direction)
    .map((reply) => reply.when)
    .filter(hasText);

  return plain(notes.map((note) => note.trim()).join('; '));
}

const CAPTIONS: StepCaptionBuilders = {
  http: (contract) => ({ ...NONE, request: plain(namesOf(contract.body)) }),
  grpc: () => NONE,
  websocket: (contract) => ({
    request: null,
    forward: replyCaption(contract.replies, MESSAGE_DIRECTION.forward),
    backward: replyCaption(contract.replies, MESSAGE_DIRECTION.backward),
  }),
  async: () => NONE,
  data: (contract) => {
    const names = namesOf(contract.condition);

    return { ...NONE, request: names === '' ? null : { key: 'flow.where', text: names } };
  },
  generic: (contract) => ({ ...NONE, request: plain(namesOf(contract.input)) }),
};

export function stepCaptions(contract: Contract): StepCaptions {
  const build = CAPTIONS[contract.form] as (contract: Contract) => StepCaptions;

  return build(contract);
}

export function detailSections(contract: Contract): DetailSection[] {
  const build = BUILDERS[contract.form] as (contract: Contract) => DetailSection[];

  return build(contract);
}

export function fieldName(name: string): FieldNameParts {
  const at = name.lastIndexOf('.');
  const depth = name.split('.').length - 1;

  return at < 0
    ? { depth: 0, parent: '', leaf: name }
    : { depth, parent: name.slice(0, at + 1), leaf: name.slice(at + 1) };
}

const WARN_KEYS: Readonly<Record<ContractWarningCode, string>> = {
  path_no_slash: 'warn.pathSlash',
  path_param_undeclared: 'warn.paramUndescribed',
  status_range: 'warn.codeRange',
  duplicate_status: 'warn.duplicateStatus',
  duplicate_field: 'warn.duplicateName',
  field_no_name: 'warn.unnamedField',
};

/** The same words as under the field in edit mode. */
export function warningText(warning: ContractWarning, t: Translate): string {
  // A repeated code is "Code" in HTTP responses and "Status" in gRPC errors: the path tells which.
  const base =
    warning.code === CONTRACT_WARNING.duplicateStatus && warning.path[0] === 'responses'
      ? 'warn.duplicateCode'
      : WARN_KEYS[warning.code];

  const name = typeof warning.params?.['name'] === 'string' ? warning.params['name'] : null;

  return warning.code === CONTRACT_WARNING.duplicateField && name !== null
    ? `${t(base)}: ${name}`
    : t(base, warning.params);
}

/** A repeated message is a warning of the edge, so `description.warnings` of one contract lacks it. */
export function rowWarningTexts(row: ContractListRow, t: Translate): string[] {
  const texts = row.description.warnings.map((warning) => warningText(warning, t));

  return row.isDuplicateMessage ? [...texts, t('warn.duplicateMessage')] : texts;
}
