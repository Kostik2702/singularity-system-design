import type { Contract, ContractField, ContractFormKey, MessageDirection } from '../../model';
import {
  byStatus,
  isErrorResponse,
  isFilledError,
  isFilledResponse,
  toneOf,
  type ContractWarning,
  type FlowTone,
} from '../../model/contracts/forms';
import type { ListRow } from './rows';
import type { T } from './use-t';

/** Часть детали как данные: порядок и состав разделов формы; без `switch` по форме - таблица `BUILDERS`. */
export type Item =
  | { kind: 'fields'; label: string; fields: readonly ContractField[] }
  | { kind: 'example'; caption: string; text: string }
  | { kind: 'text'; label: string; text: string; mono?: boolean; wrap?: boolean }
  | { kind: 'codes'; rows: readonly { key: string; code: string; description: string }[] }
  | {
      kind: 'outcome';
      key: string;
      code: string;
      tone: FlowTone;
      /** A WebSocket message: which side of the edge sends it. */
      direction?: MessageDirection;
      description: string;
      items: readonly Item[];
    };

export interface Section {
  key: string;
  /** Ключ заголовка в пространстве `contracts`. */
  title: string;
  items: readonly Item[];
}

const filled = (text: string | undefined): text is string =>
  text !== undefined && text.trim() !== '';

const fields = (label: string, list: readonly ContractField[] | undefined): Item[] =>
  list !== undefined && list.length > 0 ? [{ kind: 'fields', label, fields: list }] : [];
const example = (caption: string, text: string | undefined): Item[] =>
  filled(text) ? [{ kind: 'example', caption, text }] : [];
const text = (label: string, value: string | undefined, mono = false): Item[] =>
  filled(value) ? [{ kind: 'text', label, text: value, mono }] : [];
/** An address in a tag: it has no spaces to break at, so a long one breaks inside the tag. */
const address = (label: string, value: string | undefined): Item[] =>
  filled(value) ? [{ kind: 'text', label, text: value, mono: true, wrap: true }] : [];
/** An error is marked by `status` in gRPC and by `code` elsewhere; the other key is not read (FR-95). */
const codes = (c: Of<'grpc' | 'websocket' | 'async' | 'data' | 'generic'>): Item[] => {
  const key = c.form === 'grpc' ? 'status' : 'code';
  const list:
    readonly { id: string; code?: string; status?: string; description?: string }[] | undefined =
    c.errors;
  const shown = (list ?? []).filter((e) => isFilledError(e, key));

  return shown.length > 0
    ? [
        {
          kind: 'codes',
          rows: shown.map((e) => ({
            key: e.id,
            code: e[key] ?? '',
            description: e.description ?? '',
          })),
        },
      ]
    : [];
};

const section = (key: string, title: string, items: readonly Item[]): Section[] =>
  items.length > 0 ? [{ key, title, items }] : [];

type Of<K extends ContractFormKey> = Extract<Contract, { form: K }>;

const BUILDERS: { [K in ContractFormKey]: (c: Of<K>) => Section[] } = {
  http: (c) => {
    const responses = byStatus(c.responses ?? []).filter(isFilledResponse);
    const outcome = (r: (typeof responses)[number]): Item => ({
      kind: 'outcome',
      key: r.id,
      code: r.status === undefined ? '' : String(r.status),
      tone: r.status === undefined ? 'neutral' : toneOf(r.status),
      description: r.description ?? '',
      items: [
        ...fields('block.headers', r.headers),
        ...fields('block.responseBody', r.body),
        ...example('example.response', r.example),
      ],
    });

    return [
      ...section('request', 'section.request', [
        ...text('form.contentType', c.contentType, true),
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
      ...text('form.message', c.request?.message, true),
      ...fields('block.metadata', c.metadata),
      ...fields('block.fields', c.request?.fields),
      ...example('example.request', c.request?.example),
    ]),
    ...section('result', 'section.result', [
      ...text('form.message', c.response?.message, true),
      ...fields('block.fields', c.response?.fields),
      ...example('example.response', c.response?.example),
    ]),
    ...section('errors', 'section.errors', codes(c)),
  ],
  websocket: (c) => {
    const message = (
      key: string,
      m: { name: string; direction: MessageDirection; fields?: ContractField[]; example?: string },
      when?: string,
    ): Item => ({
      kind: 'outcome',
      key,
      code: m.name,
      tone: 'neutral',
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

/** Подпись под стрелкой схемы (ux.md §2.2): `key` - обёртка текста в переводе, `null` - текст как есть. */
export interface StepCaption {
  key: string | null;
  text: string;
}

export interface StepCaptions {
  request: StepCaption | null;
  /** Подписи стрелок исходов по направлению относительно стрелки связи. */
  forward: StepCaption | null;
  backward: StepCaption | null;
}

const MAX_NAMES = 6;

/** Имена полей блока для подписи: первые 6 и «+N». */
function namesOf(list: readonly ContractField[] | undefined): string {
  const names = (list ?? []).map((f) => f.name.trim()).filter((n) => n !== '');
  const shown = names.slice(0, MAX_NAMES).join(', ');

  return names.length > MAX_NAMES ? `${shown} +${names.length - MAX_NAMES}` : shown;
}

const plain = (text: string): StepCaption | null => (text === '' ? null : { key: null, text });
const NONE: StepCaptions = { request: null, forward: null, backward: null };

/** Подписи под стрелками по форме: таблица, как `BUILDERS`; формы без подписей - `NONE`. */
const CAPTIONS: { [K in ContractFormKey]: (c: Of<K>) => StepCaptions } = {
  http: (c) => ({ ...NONE, request: plain(namesOf(c.body)) }),
  grpc: () => NONE,
  websocket: (c) => {
    const when = (dir: 'forward' | 'backward') =>
      plain(
        (c.replies ?? [])
          .filter((r) => r.direction === dir && filled(r.when))
          .map((r) => r.when!.trim())
          .join('; '),
      );

    return { request: null, forward: when('forward'), backward: when('backward') };
  },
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
export function detailSections(contract: Contract): Section[] {
  const build = BUILDERS[contract.form] as (c: Contract) => Section[];

  return build(contract);
}

/** Вложенное имя `customer.id` / `items[].sku`: глубина и родительская часть (FR-38). */
export function fieldName(name: string): { depth: number; parent: string; leaf: string } {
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
export function warningText(w: ContractWarning, t: T): string {
  // Повтор кода у ответов HTTP подписан «Код», у ошибок gRPC - «Статус»: текст по пути предупреждения.
  const base =
    w.code === 'duplicate_status' && w.path[0] === 'responses'
      ? 'warn.duplicateCode'
      : WARN_KEYS[w.code];

  if (base === undefined) {
    return w.code;
  }

  const name = typeof w.params?.['name'] === 'string' ? w.params['name'] : null;

  return w.code === 'duplicate_field' && name !== null ? `${t(base)}: ${name}` : t(base, w.params);
}

/** Тексты предупреждений контракта для строки и детали: проверки формы и повтор сообщения (FR-61); `queue_conflict` не входит (ux.md §2.4). */
export function rowWarningTexts(row: ListRow, t: T): string[] {
  const texts = row.description.warnings.map((w) => warningText(w, t));

  return row.duplicateMessage ? [...texts, t('warn.duplicateMessage')] : texts;
}
