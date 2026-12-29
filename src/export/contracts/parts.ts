import type {
  MarkdownBlocks,
  MarkdownPartsContext,
  MarkdownErrorRow,
  WsMessageBlock,
} from '@/common/types/export/contracts-parts';
import type {
  AsyncContract,
  ContractErrorEntry,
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
} from '@/common/types/model/contracts/contract';
import { MESSAGE_DIRECTION } from '@/common/constants/model/message-direction';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import {
  byStatus,
  isErrorResponse,
  isFilledError,
  isFilledResponse,
} from '@/model/contracts/forms';
import { cell, codeBlock, codeSpan, paragraphs } from './text';

function isBlank(s: string | undefined): boolean {
  return s === undefined || s.trim() === '';
}

export function caption(text: string): string[] {
  return [`**${text}**`];
}

export function text(heading: string, value: string | undefined): MarkdownBlocks {
  return value === undefined || isBlank(value) ? [] : [caption(heading), ...paragraphs(value)];
}

function code(heading: string, value: string | undefined): MarkdownBlocks {
  return value === undefined || isBlank(value) ? [] : [[`**${heading}:** ${codeSpan(value)}`]];
}

function table(
  ctx: MarkdownPartsContext,
  fields: readonly ContractField[] | undefined,
): MarkdownBlocks {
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

function fields(
  ctx: MarkdownPartsContext,
  heading: string,
  block: readonly ContractField[] | undefined,
): MarkdownBlocks {
  return block === undefined || block.length === 0 ? [] : [caption(heading), ...table(ctx, block)];
}

function example(heading: string, value: string | undefined): MarkdownBlocks {
  const block = value === undefined ? null : codeBlock(value);

  return block === null ? [] : [caption(heading), block];
}

/**
 * Errors by code or by gRPC status: `key` is the one key of the form that marks an error.
 * The other key is unknown to the form and is never read (FR-95).
 */
function errors(
  ctx: MarkdownPartsContext,
  items: readonly MarkdownErrorRow[] | undefined,
  key: 'code' | 'status',
): MarkdownBlocks {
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

function codeItems(
  ctx: MarkdownPartsContext,
  items: readonly ContractErrorEntry[] | undefined,
): MarkdownBlocks {
  return errors(ctx, items, 'code');
}

function http(ctx: MarkdownPartsContext, c: HttpContract): MarkdownBlocks {
  const l = ctx.labels;
  const response = (r: HttpResponse): MarkdownBlocks => {
    const status = r.status === undefined ? '' : ` ${r.status}`;
    const description = r.description === undefined ? [] : paragraphs(r.description);

    return [
      caption(`${l.response}${status}`),
      ...description,
      ...fields(ctx, l.headers, r.headers),
      ...fields(ctx, l.responseBody, r.body),
      ...example(l.example, r.example),
    ];
  };

  const shown = byStatus(c.responses ?? []).filter(isFilledResponse);
  const part = (heading: string, list: readonly HttpResponse[]): MarkdownBlocks =>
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

function grpcPart(
  ctx: MarkdownPartsContext,
  heading: string,
  part: GrpcPart | undefined,
): MarkdownBlocks {
  if (part === undefined) {
    return [];
  }

  const message =
    part.message === undefined || isBlank(part.message) ? [] : [[codeSpan(part.message)]];
  const body = [...message, ...table(ctx, part.fields), ...exampleOnly(part.example)];

  return body.length === 0 ? [] : [caption(heading), ...body];
}

function exampleOnly(value: string | undefined): MarkdownBlocks {
  const block = value === undefined ? null : codeBlock(value);

  return block === null ? [] : [block];
}

function grpc(ctx: MarkdownPartsContext, c: GrpcContract): MarkdownBlocks {
  const l = ctx.labels;

  return [
    ...fields(ctx, l.metadata, c.metadata),
    ...grpcPart(ctx, l.request, c.request),
    ...grpcPart(ctx, l.response, c.response),
    ...errors(ctx, c.errors, 'status'),
  ];
}

function direction(ctx: MarkdownPartsContext, dir: MessageDirection): string {
  return dir === MESSAGE_DIRECTION.forward
    ? `${ctx.endNames.from} → ${ctx.endNames.to}`
    : `${ctx.endNames.to} → ${ctx.endNames.from}`;
}

/** `when` is a key of a reply only: the caller passes it, the first message has none. */
function wsMessage(
  ctx: MarkdownPartsContext,
  { heading, message, when }: WsMessageBlock,
): MarkdownBlocks {
  const name = codeSpan(message.name);
  const head =
    name === ''
      ? direction(ctx, message.direction)
      : `${name} — ${direction(ctx, message.direction)}`;

  return [
    caption(heading),
    [head],
    ...text(ctx.labels.when, when),
    ...table(ctx, message.fields),
    ...exampleOnly(message.example),
  ];
}

function websocket(ctx: MarkdownPartsContext, c: WebSocketContract): MarkdownBlocks {
  const l = ctx.labels;

  return [
    ...code(l.path, c.path),
    ...wsMessage(ctx, { heading: l.message, message: c.message }),
    ...(c.replies ?? []).flatMap((reply) =>
      wsMessage(ctx, { heading: l.reply, message: reply, when: reply.when }),
    ),
    ...codeItems(ctx, c.errors),
  ];
}

function asyncForm(ctx: MarkdownPartsContext, c: AsyncContract): MarkdownBlocks {
  const l = ctx.labels;

  return [
    ...fields(ctx, l.headers, c.headers),
    ...fields(ctx, l.payload, c.payload),
    ...example(l.example, c.example),
    ...codeItems(ctx, c.errors),
  ];
}

function data(ctx: MarkdownPartsContext, c: DataContract): MarkdownBlocks {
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

function generic(ctx: MarkdownPartsContext, c: GenericContract): MarkdownBlocks {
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
export function formParts(ctx: MarkdownPartsContext, c: Contract): MarkdownBlocks {
  switch (c.form) {
    case EDGE_TYPE.http:
      return http(ctx, c);
    case EDGE_TYPE.grpc:
      return grpc(ctx, c);
    case EDGE_TYPE.websocket:
      return websocket(ctx, c);
    case EDGE_TYPE.async:
      return asyncForm(ctx, c);
    case EDGE_TYPE.data:
      return data(ctx, c);
    case EDGE_TYPE.generic:
      return generic(ctx, c);
  }
}
