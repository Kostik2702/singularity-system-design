import type {
  MarkdownBlocks,
  MarkdownPartsContext,
  MarkdownErrorRow,
  WebSocketMessageBlock,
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
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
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
  context: MarkdownPartsContext,
  fields: readonly ContractField[] | undefined,
): MarkdownBlocks {
  if (fields === undefined || fields.length === 0) {
    return [];
  }

  const labels = context.labels;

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
  context: MarkdownPartsContext,
  heading: string,
  block: readonly ContractField[] | undefined,
): MarkdownBlocks {
  return block === undefined || block.length === 0
    ? []
    : [caption(heading), ...table(context, block)];
}

function example(heading: string, value: string | undefined): MarkdownBlocks {
  const block = value === undefined ? null : codeBlock(value);

  return block === null ? [] : [caption(heading), block];
}

/** `key` is the one key of the form that marks an error; the other one is unknown to the form and never read. */
function errors(
  context: MarkdownPartsContext,
  items: readonly MarkdownErrorRow[] | undefined,
  key: 'code' | 'status',
): MarkdownBlocks {
  const rows = (items ?? []).filter((row) => isFilledError(row, key));

  if (rows.length === 0) {
    return [];
  }

  const labels = context.labels;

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
  context: MarkdownPartsContext,
  items: readonly ContractErrorEntry[] | undefined,
): MarkdownBlocks {
  return errors(context, items, 'code');
}

function http(context: MarkdownPartsContext, contract: HttpContract): MarkdownBlocks {
  const labels = context.labels;
  const response = (httpResponse: HttpResponse): MarkdownBlocks => {
    const status = httpResponse.status === undefined ? '' : ` ${httpResponse.status}`;
    const description =
      httpResponse.description === undefined ? [] : paragraphs(httpResponse.description);

    return [
      caption(`${labels.response}${status}`),
      ...description,
      ...fields(context, labels.headers, httpResponse.headers),
      ...fields(context, labels.responseBody, httpResponse.body),
      ...example(labels.example, httpResponse.example),
    ];
  };

  const shown = byStatus(contract.responses ?? []).filter(isFilledResponse);
  const part = (heading: string, list: readonly HttpResponse[]): MarkdownBlocks =>
    list.length === 0 ? [] : [caption(heading), ...list.flatMap(response)];

  return [
    ...fields(context, labels.pathParams, contract.pathParams),
    ...fields(context, labels.query, contract.query),
    ...fields(context, labels.headers, contract.headers),
    ...code(labels.contentType, contract.contentType),
    ...fields(context, labels.body, contract.body),
    ...example(labels.example, contract.example),
    ...part(
      labels.responses,
      shown.filter((httpResponse) => !isErrorResponse(httpResponse)),
    ),
    ...part(labels.errors, shown.filter(isErrorResponse)),
  ];
}

function grpcPart(
  context: MarkdownPartsContext,
  heading: string,
  part: GrpcPart | undefined,
): MarkdownBlocks {
  if (part === undefined) {
    return [];
  }

  const message =
    part.message === undefined || isBlank(part.message) ? [] : [[codeSpan(part.message)]];
  const body = [...message, ...table(context, part.fields), ...exampleOnly(part.example)];

  return body.length === 0 ? [] : [caption(heading), ...body];
}

function exampleOnly(value: string | undefined): MarkdownBlocks {
  const block = value === undefined ? null : codeBlock(value);

  return block === null ? [] : [block];
}

function grpc(context: MarkdownPartsContext, contract: GrpcContract): MarkdownBlocks {
  const labels = context.labels;

  return [
    ...fields(context, labels.metadata, contract.metadata),
    ...grpcPart(context, labels.request, contract.request),
    ...grpcPart(context, labels.response, contract.response),
    ...errors(context, contract.errors, 'status'),
  ];
}

function direction(context: MarkdownPartsContext, messageDirection: MessageDirection): string {
  return messageDirection === MESSAGE_DIRECTION.forward
    ? `${context.endNames.from} → ${context.endNames.to}`
    : `${context.endNames.to} → ${context.endNames.from}`;
}

/** `when` is a key of a reply only: the caller passes it, the first message has none. */
function webSocketMessage(
  context: MarkdownPartsContext,
  { heading, message, when }: WebSocketMessageBlock,
): MarkdownBlocks {
  const name = codeSpan(message.name);
  const head =
    name === ''
      ? direction(context, message.direction)
      : `${name} — ${direction(context, message.direction)}`;

  return [
    caption(heading),
    [head],
    ...text(context.labels.when, when),
    ...table(context, message.fields),
    ...exampleOnly(message.example),
  ];
}

function websocket(context: MarkdownPartsContext, contract: WebSocketContract): MarkdownBlocks {
  const labels = context.labels;

  return [
    ...code(labels.path, contract.path),
    ...webSocketMessage(context, { heading: labels.message, message: contract.message }),
    ...(contract.replies ?? []).flatMap((reply) =>
      webSocketMessage(context, { heading: labels.reply, message: reply, when: reply.when }),
    ),
    ...codeItems(context, contract.errors),
  ];
}

function asyncForm(context: MarkdownPartsContext, contract: AsyncContract): MarkdownBlocks {
  const labels = context.labels;

  return [
    ...fields(context, labels.headers, contract.headers),
    ...fields(context, labels.payload, contract.payload),
    ...example(labels.example, contract.example),
    ...codeItems(context, contract.errors),
  ];
}

function data(context: MarkdownPartsContext, contract: DataContract): MarkdownBlocks {
  const labels = context.labels;

  return [
    ...fields(context, labels.condition, contract.condition),
    ...text(labels.conditionText, contract.conditionText),
    ...fields(context, labels.dataIn, contract.data),
    ...fields(context, labels.result, contract.result),
    ...example(labels.example, contract.example),
    ...codeItems(context, contract.errors),
    ...text(labels.consistency, contract.consistency),
  ];
}

function generic(context: MarkdownPartsContext, contract: GenericContract): MarkdownBlocks {
  const labels = context.labels;

  return [
    ...fields(context, labels.input, contract.input),
    ...example(labels.inputExample, contract.inputExample),
    ...fields(context, labels.output, contract.output),
    ...example(labels.outputExample, contract.outputExample),
    ...codeItems(context, contract.errors),
  ];
}

/** In the order of the form; empty parts are skipped. */
export function formParts(context: MarkdownPartsContext, contract: Contract): MarkdownBlocks {
  switch (contract.form) {
    case EDGE_TYPE.http:
      return http(context, contract);
    case EDGE_TYPE.grpc:
      return grpc(context, contract);
    case EDGE_TYPE.websocket:
      return websocket(context, contract);
    case EDGE_TYPE.async:
      return asyncForm(context, contract);
    case EDGE_TYPE.data:
      return data(context, contract);
    case EDGE_TYPE.generic:
      return generic(context, contract);
  }
}
