import type {
  DetailItem,
  DetailSection,
  StepCaption,
  StepCaptions,
  AnyContractErrorEntry,
  DetailBuilders,
  FieldNameParts,
  StepCaptionBuilders,
} from '@/common/types/features/contracts/detail-model';
import type { ContractListRow } from '@/common/types/features/contracts/rows';
import type { Translate } from '@/common/types/features/contracts/translate';
import type {
  Contract,
  ContractField,
  WsMessage,
  WsReply,
  MessageDirection,
} from '@/common/types/model/contracts/contract';
import type { ContractWarning, ContractOfForm } from '@/common/types/model/contracts/contract-form';
import { DETAIL_ITEM_KIND } from '@/common/constants/features/detail-item-kind';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { CONTRACT_FLOW_TONE } from '@/common/constants/model/contract-flow-tone';
import { MESSAGE_DIRECTION } from '@/common/constants/model/message-direction';
import { CONTRACT_WARNING } from '@/common/constants/model/contract-warning';
import {
  byStatus,
  isErrorResponse,
  isFilledError,
  isFilledResponse,
  toneOf,
} from '@/model/contracts/forms';

function filled(text: string | undefined): text is string {
  return text !== undefined && text.trim() !== '';
}

function fields(label: string, list: readonly ContractField[] | undefined): DetailItem[] {
  return list !== undefined && list.length > 0
    ? [{ kind: DETAIL_ITEM_KIND.fields, label, fields: list }]
    : [];
}

function example(caption: string, text: string | undefined): DetailItem[] {
  return filled(text) ? [{ kind: DETAIL_ITEM_KIND.example, caption, text }] : [];
}

function text(label: string, value: string | undefined): DetailItem[] {
  return filled(value) ? [{ kind: DETAIL_ITEM_KIND.text, label, text: value, mono: false }] : [];
}

function monoText(label: string, value: string | undefined): DetailItem[] {
  return filled(value) ? [{ kind: DETAIL_ITEM_KIND.text, label, text: value, mono: true }] : [];
}

/** An address in a tag: it has no spaces to break at, so a long one breaks inside the tag. */
function address(label: string, value: string | undefined): DetailItem[] {
  return filled(value)
    ? [{ kind: DETAIL_ITEM_KIND.text, label, text: value, mono: true, wrap: true }]
    : [];
}

/** An error is marked by `status` in gRPC and by `code` elsewhere; the other key is not read (FR-95). */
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
  const list: readonly AnyContractErrorEntry[] | undefined = contract.errors;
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
  http: (c) => {
    const responses = byStatus(c.responses ?? []).filter(isFilledResponse);
    const outcome = (r: (typeof responses)[number]): DetailItem => ({
      kind: DETAIL_ITEM_KIND.outcome,
      key: r.id,
      code: r.status === undefined ? '' : String(r.status),
      tone: r.status === undefined ? CONTRACT_FLOW_TONE.neutral : toneOf(r.status),
      description: r.description ?? '',
      items: [
        ...fields('block.headers', r.headers),
        ...fields('block.responseBody', r.body),
        ...example('example.response', r.example),
      ],
    });

    return [
      ...section('request', 'section.request', [
        ...monoText('form.contentType', c.contentType),
        ...fields('block.pathParams', c.pathParams),
        ...fields('block.query', c.query),
        ...fields('block.headers', c.headers),
        ...fields('block.requestBody', c.body),
        ...example('example.request', c.example),
      ]),
      ...section(
        'responses',
        'section.responses',
        responses.filter((r) => !isErrorResponse(r)).map(outcome),
      ),
      ...section('errors', 'section.errors', responses.filter(isErrorResponse).map(outcome)),
    ];
  },
  grpc: (c) => [
    ...section('request', 'section.request', [
      ...address('form.service', c.service),
      ...monoText('form.message', c.request?.message),
      ...fields('block.metadata', c.metadata),
      ...fields('block.fields', c.request?.fields),
      ...example('example.request', c.request?.example),
    ]),
    ...section('result', 'section.result', [
      ...monoText('form.message', c.response?.message),
      ...fields('block.fields', c.response?.fields),
      ...example('example.response', c.response?.example),
    ]),
    ...section('errors', 'section.errors', codes(c)),
  ],
  websocket: (c) => {
    const message = (key: string, m: WsMessage, when?: string): DetailItem => ({
      kind: DETAIL_ITEM_KIND.outcome,
      key,
      code: m.name,
      tone: CONTRACT_FLOW_TONE.neutral,
      direction: m.direction,
      description: when ?? '',
      items: [...fields('block.fields', m.fields), ...example('example.message', m.example)],
    });

    return [
      ...section('messages', 'section.messages', [
        ...address('form.wsPath', c.path),
        message('message', c.message),
        ...(c.replies ?? []).map((r) => message(r.id, r, r.when)),
      ]),
      ...section('errors', 'section.errors', codes(c)),
    ];
  },
  async: (c) => [
    ...section('message', 'section.message', [
      ...fields('block.headersAndKey', c.headers),
      ...fields('block.payload', c.payload),
      ...example('example.message', c.example),
    ]),
    ...section('errors', 'section.processingErrors', codes(c)),
  ],
  data: (c) => [
    ...section('operation', 'section.operation', [
      ...fields('block.condition', c.condition),
      ...text('form.conditionText', c.conditionText),
      ...fields('block.data', c.data),
    ]),
    ...section('result', 'section.result', [
      ...fields('block.result', c.result),
      ...example('example.generic', c.example),
    ]),
    ...section('errors', 'section.errors', codes(c)),
    ...section('consistency', 'section.consistency', text('section.consistency', c.consistency)),
  ],
  generic: (c) => [
    ...section('input', 'section.input', [
      ...fields('block.input', c.input),
      ...example('example.input', c.inputExample),
    ]),
    ...section('result', 'section.result', [
      ...fields('block.output', c.output),
      ...example('example.output', c.outputExample),
    ]),
    ...section('errors', 'section.errors', codes(c)),
  ],
};

const MAX_NAMES = 6;

/** Имена полей блока для подписи: первые 6 и «+N». */
function namesOf(list: readonly ContractField[] | undefined): string {
  const names = (list ?? []).map((f) => f.name.trim()).filter((n) => n !== '');
  const shown = names.slice(0, MAX_NAMES).join(', ');

  return names.length > MAX_NAMES ? `${shown} +${names.length - MAX_NAMES}` : shown;
}

function plain(text: string): StepCaption | null {
  return text === '' ? null : { key: null, text };
}

const NONE: StepCaptions = { request: null, forward: null, backward: null };

/** The `when` notes of the replies that go one way. */
function replyCaption(
  replies: readonly WsReply[] | undefined,
  direction: MessageDirection,
): StepCaption | null {
  const notes = (replies ?? [])
    .filter((reply) => reply.direction === direction)
    .map((reply) => reply.when)
    .filter(filled);

  return plain(notes.map((note) => note.trim()).join('; '));
}

/** Подписи под стрелками по форме: таблица, как `BUILDERS`; формы без подписей - `NONE`. */
const CAPTIONS: StepCaptionBuilders = {
  http: (c) => ({ ...NONE, request: plain(namesOf(c.body)) }),
  grpc: () => NONE,
  websocket: (c) => ({
    request: null,
    forward: replyCaption(c.replies, MESSAGE_DIRECTION.forward),
    backward: replyCaption(c.replies, MESSAGE_DIRECTION.backward),
  }),
  async: () => NONE,
  data: (c) => {
    const names = namesOf(c.condition);

    return { ...NONE, request: names === '' ? null : { key: 'flow.where', text: names } };
  },
  generic: (c) => ({ ...NONE, request: plain(namesOf(c.input)) }),
};

export function stepCaptions(contract: Contract): StepCaptions {
  const build = CAPTIONS[contract.form] as (c: Contract) => StepCaptions;

  return build(contract);
}

/** Разделы детали контракта: пустые части не попадают в модель (FR-23). */
export function detailSections(contract: Contract): DetailSection[] {
  const build = BUILDERS[contract.form] as (c: Contract) => DetailSection[];

  return build(contract);
}

/** Вложенное имя `customer.id` / `items[].sku`: глубина и родительская часть (FR-38). */
export function fieldName(name: string): FieldNameParts {
  const at = name.lastIndexOf('.');
  const depth = name.split('.').length - 1;

  return at < 0
    ? { depth: 0, parent: '', leaf: name }
    : { depth, parent: name.slice(0, at + 1), leaf: name.slice(at + 1) };
}

const WARN_KEYS: Readonly<Record<string, string>> = {
  path_no_slash: 'warn.pathSlash',
  path_param_undeclared: 'warn.paramUndescribed',
  status_range: 'warn.codeRange',
  duplicate_status: 'warn.duplicateStatus',
  duplicate_field: 'warn.duplicateName',
  field_no_name: 'warn.unnamedField',
};

/** Текст предупреждения модели: тот же, что под полем в правке (ux.md §2.4); неизвестный код - как есть. */
export function warningText(w: ContractWarning, t: Translate): string {
  // Повтор кода у ответов HTTP подписан «Код», у ошибок gRPC - «Статус»: текст по пути предупреждения.
  const base =
    w.code === CONTRACT_WARNING.duplicateStatus && w.path[0] === 'responses'
      ? 'warn.duplicateCode'
      : WARN_KEYS[w.code];

  if (base === undefined) {
    return w.code;
  }

  const name = typeof w.params?.['name'] === 'string' ? w.params['name'] : null;

  return w.code === CONTRACT_WARNING.duplicateField && name !== null
    ? `${t(base)}: ${name}`
    : t(base, w.params);
}

/** Тексты предупреждений контракта для строки и детали: проверки формы и повтор сообщения (FR-61); `queue_conflict` не входит (ux.md §2.4). */
export function rowWarningTexts(row: ContractListRow, t: Translate): string[] {
  const texts = row.description.warnings.map((w) => warningText(w, t));

  return row.duplicateMessage ? [...texts, t('warn.duplicateMessage')] : texts;
}
