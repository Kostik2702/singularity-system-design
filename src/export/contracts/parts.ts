import {
  byStatus,
  isErrorResponse,
  isFilledError,
  isFilledResponse,
} from '../../model/contracts/forms';
import type {
  AsyncContract,
  CodeItem,
  Contract,
  ContractField,
  DataContract,
  GenericContract,
  GrpcContract,
  GrpcPart,
  HttpContract,
  HttpResponse,
  MessageDirection,
  WebSocketContract,
  WsMessage,
} from '../../model/contracts';
import type { ContractsMarkdownLabels } from './labels';
import { cell, codeBlock, codeSpan, paragraphs } from './text';

export type Blocks = string[][];

export interface PartsContext {
  readonly labels: ContractsMarkdownLabels;
  /** Names of the nodes of the edge; already escaped. */
  readonly endNames: { readonly from: string; readonly to: string };
}

const isBlank = (s: string | undefined): boolean => s === undefined || s.trim() === '';

export const caption = (text: string): string[] => [`**${text}**`];

export const text = (heading: string, value: string | undefined): Blocks =>
  value === undefined || isBlank(value) ? [] : [caption(heading), ...paragraphs(value)];

const code = (heading: string, value: string | undefined): Blocks =>
  value === undefined || isBlank(value) ? [] : [[`**${heading}:** ${codeSpan(value)}`]];

function table(ctx: PartsContext, fields: readonly ContractField[] | undefined): Blocks {
  if (fields === undefined || fields.length === 0) {
    return [];
  }

  const l = ctx.labels;

  return [
    [
      `| ${l.fieldName} | ${l.fieldType} | ${l.fieldRequired} | ${l.fieldDescription} |`,
      '| --- | --- | --- | --- |',
      ...fields.map(
        (f) =>
          `| ${cell(f.name)} | ${cell(f.type)} | ${f.required === true ? l.yes : l.no} | ${cell(f.description ?? '')} |`,
      ),
    ],
  ];
}

const fields = (
  ctx: PartsContext,
  heading: string,
  block: readonly ContractField[] | undefined,
): Blocks =>
  block === undefined || block.length === 0 ? [] : [caption(heading), ...table(ctx, block)];

const example = (heading: string, value: string | undefined): Blocks => {
  const block = value === undefined ? null : codeBlock(value);

  return block === null ? [] : [caption(heading), block];
};

/**
 * Errors by code or by gRPC status: `key` is the one key of the form that marks an error.
 * The other key is unknown to the form and is never read (FR-95).
 */
function errors(
  ctx: PartsContext,
  items: readonly { code?: string; status?: string; description?: string }[] | undefined,
  key: 'code' | 'status',
): Blocks {
  const rows = (items ?? []).filter((e) => isFilledError(e, key));

  if (rows.length === 0) {
    return [];
  }

  const l = ctx.labels;

  return [
    caption(l.errors),
    [
      `| ${l[key]} | ${l.fieldDescription} |`,
      '| --- | --- |',
      ...rows.map((e) => `| ${cell(e[key] ?? '')} | ${cell(e.description ?? '')} |`),
    ],
  ];
}

const codeItems = (ctx: PartsContext, items: readonly CodeItem[] | undefined): Blocks =>
  errors(ctx, items, 'code');

function http(ctx: PartsContext, c: HttpContract): Blocks {
  const l = ctx.labels;
  const response = (r: HttpResponse): Blocks => {
    const status = r.status === undefined ? '' : ` ${r.status}`;

    return [
      caption(`${l.response}${status}`),
      ...(r.description === undefined ? [] : paragraphs(r.description)),
      ...fields(ctx, l.headers, r.headers),
      ...fields(ctx, l.responseBody, r.body),
      ...example(l.example, r.example),
    ];
  };

  const shown = byStatus(c.responses ?? []).filter(isFilledResponse);
  const part = (heading: string, list: readonly HttpResponse[]): Blocks =>
    list.length === 0 ? [] : [caption(heading), ...list.flatMap(response)];

  return [
    ...fields(ctx, l.pathParams, c.pathParams),
    ...fields(ctx, l.query, c.query),
    ...fields(ctx, l.headers, c.headers),
    ...code(l.contentType, c.contentType),
    ...fields(ctx, l.body, c.body),
    ...example(l.example, c.example),
    ...part(
      l.responses,
      shown.filter((r) => !isErrorResponse(r)),
    ),
    ...part(l.errors, shown.filter(isErrorResponse)),
  ];
}

function grpcPart(ctx: PartsContext, heading: string, part: GrpcPart | undefined): Blocks {
  if (part === undefined) {
    return [];
  }

  const message = isBlank(part.message) ? [] : [[codeSpan(part.message!)]];
  const body = [...message, ...table(ctx, part.fields), ...exampleOnly(part.example)];

  return body.length === 0 ? [] : [caption(heading), ...body];
}

const exampleOnly = (value: string | undefined): Blocks => {
  const block = value === undefined ? null : codeBlock(value);

  return block === null ? [] : [block];
};

function grpc(ctx: PartsContext, c: GrpcContract): Blocks {
  const l = ctx.labels;

  return [
    ...fields(ctx, l.metadata, c.metadata),
    ...grpcPart(ctx, l.request, c.request),
    ...grpcPart(ctx, l.response, c.response),
    ...errors(ctx, c.errors, 'status'),
  ];
}

const direction = (ctx: PartsContext, dir: MessageDirection): string =>
  dir === 'forward'
    ? `${ctx.endNames.from} → ${ctx.endNames.to}`
    : `${ctx.endNames.to} → ${ctx.endNames.from}`;

/** `when` is a key of a reply only: the caller passes it, the first message has none. */
function wsMessage(ctx: PartsContext, heading: string, m: WsMessage, when?: string): Blocks {
  const name = codeSpan(m.name);
  const head =
    name === '' ? direction(ctx, m.direction) : `${name} — ${direction(ctx, m.direction)}`;

  return [
    caption(heading),
    [head],
    ...text(ctx.labels.when, when),
    ...table(ctx, m.fields),
    ...exampleOnly(m.example),
  ];
}

function websocket(ctx: PartsContext, c: WebSocketContract): Blocks {
  const l = ctx.labels;

  return [
    ...code(l.path, c.path),
    ...wsMessage(ctx, l.message, c.message),
    ...(c.replies ?? []).flatMap((r) => wsMessage(ctx, l.reply, r, r.when)),
    ...codeItems(ctx, c.errors),
  ];
}

function asyncForm(ctx: PartsContext, c: AsyncContract): Blocks {
  const l = ctx.labels;

  return [
    ...fields(ctx, l.headers, c.headers),
    ...fields(ctx, l.payload, c.payload),
    ...example(l.example, c.example),
    ...codeItems(ctx, c.errors),
  ];
}

function data(ctx: PartsContext, c: DataContract): Blocks {
  const l = ctx.labels;

  return [
    ...fields(ctx, l.condition, c.condition),
    ...text(l.conditionText, c.conditionText),
    ...fields(ctx, l.dataIn, c.data),
    ...fields(ctx, l.result, c.result),
    ...example(l.example, c.example),
    ...codeItems(ctx, c.errors),
    ...text(l.consistency, c.consistency),
  ];
}

function generic(ctx: PartsContext, c: GenericContract): Blocks {
  const l = ctx.labels;

  return [
    ...fields(ctx, l.input, c.input),
    ...example(l.inputExample, c.inputExample),
    ...fields(ctx, l.output, c.output),
    ...example(l.outputExample, c.outputExample),
    ...codeItems(ctx, c.errors),
  ];
}

/** The parts of the form, in the order of the form; empty parts are skipped (FR-104). */
export function formParts(ctx: PartsContext, c: Contract): Blocks {
  switch (c.form) {
    case 'http':
      return http(ctx, c);
    case 'grpc':
      return grpc(ctx, c);
    case 'websocket':
      return websocket(ctx, c);
    case 'async':
      return asyncForm(ctx, c);
    case 'data':
      return data(ctx, c);
    case 'generic':
      return generic(ctx, c);
  }
}
