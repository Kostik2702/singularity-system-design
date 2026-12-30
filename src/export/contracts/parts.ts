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

function isBlank(content: string | undefined): boolean {
  return content === undefined || content.trim() === '';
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

  const labels = ctx.labels;

  return [
    [
      `| ${labels.fieldName} | ${labels.fieldType} | ${labels.fieldRequired} | ${labels.fieldDescription} |`,
      '| --- | --- | --- | --- |',
      ...fields.map(
        (field) =>
          `| ${cell(field.name)} | ${cell(field.type)} | ${field.required === true ? labels.yes : labels.no} | ${cell(field.description ?? '')} |`,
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

/** `key` is the one key of the form that marks an error; the other one is unknown to the form and never read. */
function errors(
  ctx: MarkdownPartsContext,
  items: readonly MarkdownErrorRow[] | undefined,
  key: 'code' | 'status',
): MarkdownBlocks {
  const rows = (items ?? []).filter((row) => isFilledError(row, key));

  if (rows.length === 0) {
    return [];
  }

  const labels = ctx.labels;

  return [
    caption(labels.errors),
    [
      `| ${labels[key]} | ${labels.fieldDescription} |`,
      '| --- | --- |',
      ...rows.map((row) => `| ${cell(row[key] ?? '')} | ${cell(row.description ?? '')} |`),
    ],
  ];
}

function codeItems(
  ctx: MarkdownPartsContext,
  items: readonly ContractErrorEntry[] | undefined,
): MarkdownBlocks {
  return errors(ctx, items, 'code');
}

function http(ctx: MarkdownPartsContext, contract: HttpContract): MarkdownBlocks {
  const labels = ctx.labels;
  const response = (httpResponse: HttpResponse): MarkdownBlocks => {
    const status = httpResponse.status === undefined ? '' : ` ${httpResponse.status}`;
    const description =
      httpResponse.description === undefined ? [] : paragraphs(httpResponse.description);

    return [
      caption(`${labels.response}${status}`),
      ...description,
      ...fields(ctx, labels.headers, httpResponse.headers),
      ...fields(ctx, labels.responseBody, httpResponse.body),
      ...example(labels.example, httpResponse.example),
    ];
  };

  const shown = byStatus(contract.responses ?? []).filter(isFilledResponse);
  const part = (heading: string, list: readonly HttpResponse[]): MarkdownBlocks =>
    list.length === 0 ? [] : [caption(heading), ...list.flatMap(response)];

  return [
    ...fields(ctx, labels.pathParams, contract.pathParams),
    ...fields(ctx, labels.query, contract.query),
    ...fields(ctx, labels.headers, contract.headers),
    ...code(labels.contentType, contract.contentType),
    ...fields(ctx, labels.body, contract.body),
    ...example(labels.example, contract.example),
    ...part(
      labels.responses,
      shown.filter((httpResponse) => !isErrorResponse(httpResponse)),
    ),
    ...part(labels.errors, shown.filter(isErrorResponse)),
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

function grpc(ctx: MarkdownPartsContext, contract: GrpcContract): MarkdownBlocks {
  const labels = ctx.labels;

  return [
    ...fields(ctx, labels.metadata, contract.metadata),
    ...grpcPart(ctx, labels.request, contract.request),
    ...grpcPart(ctx, labels.response, contract.response),
    ...errors(ctx, contract.errors, 'status'),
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

function websocket(ctx: MarkdownPartsContext, contract: WebSocketContract): MarkdownBlocks {
  const labels = ctx.labels;

  return [
    ...code(labels.path, contract.path),
    ...wsMessage(ctx, { heading: labels.message, message: contract.message }),
    ...(contract.replies ?? []).flatMap((reply) =>
      wsMessage(ctx, { heading: labels.reply, message: reply, when: reply.when }),
    ),
    ...codeItems(ctx, contract.errors),
  ];
}

function asyncForm(ctx: MarkdownPartsContext, contract: AsyncContract): MarkdownBlocks {
  const labels = ctx.labels;

  return [
    ...fields(ctx, labels.headers, contract.headers),
    ...fields(ctx, labels.payload, contract.payload),
    ...example(labels.example, contract.example),
    ...codeItems(ctx, contract.errors),
  ];
}

function data(ctx: MarkdownPartsContext, contract: DataContract): MarkdownBlocks {
  const labels = ctx.labels;

  return [
    ...fields(ctx, labels.condition, contract.condition),
    ...text(labels.conditionText, contract.conditionText),
    ...fields(ctx, labels.dataIn, contract.data),
    ...fields(ctx, labels.result, contract.result),
    ...example(labels.example, contract.example),
    ...codeItems(ctx, contract.errors),
    ...text(labels.consistency, contract.consistency),
  ];
}

function generic(ctx: MarkdownPartsContext, contract: GenericContract): MarkdownBlocks {
  const labels = ctx.labels;

  return [
    ...fields(ctx, labels.input, contract.input),
    ...example(labels.inputExample, contract.inputExample),
    ...fields(ctx, labels.output, contract.output),
    ...example(labels.outputExample, contract.outputExample),
    ...codeItems(ctx, contract.errors),
  ];
}

/** In the order of the form; empty parts are skipped. */
export function formParts(ctx: MarkdownPartsContext, contract: Contract): MarkdownBlocks {
  switch (contract.form) {
    case EDGE_TYPE.http:
      return http(ctx, contract);
    case EDGE_TYPE.grpc:
      return grpc(ctx, contract);
    case EDGE_TYPE.websocket:
      return websocket(ctx, contract);
    case EDGE_TYPE.async:
      return asyncForm(ctx, contract);
    case EDGE_TYPE.data:
      return data(ctx, contract);
    case EDGE_TYPE.generic:
      return generic(ctx, contract);
  }
}
