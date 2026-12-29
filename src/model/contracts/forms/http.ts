import * as z from 'zod/mini';
import type {
  HttpContract,
  HttpResponse,
  CodedHttpResponse,
} from '../../../common/types/model/contracts/contract';
import type { PartWithStep } from '../../../common/types/model/contracts/contract-path';
import type {
  ContractFormDef,
  ContractWarning,
  ContractFlowTag,
  ContractFlowTone,
} from '../../../common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '../../../common/constants/model/edge-type';
import { CONTRACT_FLOW_TONE } from '../../../common/constants/model/contract-flow-tone';
import { HTTP_METHOD } from '../../../common/constants/model/http-method';
import { MESSAGE_DIRECTION } from '../../../common/constants/model/message-direction';
import { CONTRACT_WARNING } from '../../../common/constants/model/contract-warning';
import { partsWithSteps } from '../part-step';
import { commonShape, HttpResponseSchema, OptionalText, OptionalFields } from './parts';
import {
  blocksWarnings,
  isBlank,
  mergeArrows,
  missingOf,
  nonBlank,
  repeatedValues,
  tag,
} from './shared';

const MIN_STATUS_CODE = 100;
const FIRST_SUCCESS_STATUS_CODE = 200;
const FIRST_REDIRECT_STATUS_CODE = 300;
const FIRST_ERROR_STATUS_CODE = 400;
const MAX_STATUS_CODE = 599;

export const HttpContractSchema = z.looseObject({
  ...commonShape(EDGE_TYPE.http),
  method: z.string(),
  path: z.string(),
  pathParams: OptionalFields,
  query: OptionalFields,
  headers: OptionalFields,
  contentType: OptionalText,
  body: OptionalFields,
  example: OptionalText,
  responses: z.optional(z.array(HttpResponseSchema)),
});

/**
 * A copy of the responses in the order they are shown: ascending by the code, equal codes in the order they were
 * added, those without a code last (FR-48). The contract keeps its own order.
 */
export const byStatus = (responses: readonly HttpResponse[]): HttpResponse[] =>
  [...responses].sort((a, b) => {
    if (a.status === undefined || b.status === undefined) {
      return Number(a.status === undefined) - Number(b.status === undefined);
    }

    return a.status - b.status;
  });

const coded = (c: HttpContract): CodedHttpResponse[] =>
  byStatus(c.responses ?? []).filter((r): r is CodedHttpResponse => r.status !== undefined);

/** The one border of the errors for the list, the detail and the export: a code from 400 on (FR-47). */
export const isErrorResponse = (r: Pick<HttpResponse, 'status'>): boolean =>
  r.status !== undefined && r.status >= FIRST_ERROR_STATUS_CODE;

/** A response with nothing filled in is shown neither in the detail nor in the export. */
export function isFilledResponse(response: HttpResponse): boolean {
  return response.status !== undefined || !isBlank(response.description) || hasAnyContent(response);
}

function hasAnyContent(response: HttpResponse): boolean {
  return (
    (response.headers?.length ?? 0) > 0 ||
    (response.body?.length ?? 0) > 0 ||
    !isBlank(response.example)
  );
}

// Tone (ux.md §2.1): 2xx success, 1xx and 3xx neutral, an error danger.
export const toneOf = (status: number): ContractFlowTone => {
  if (isErrorResponse({ status })) {
    return CONTRACT_FLOW_TONE.danger;
  }

  const isSuccess = status >= FIRST_SUCCESS_STATUS_CODE && status < FIRST_REDIRECT_STATUS_CODE;

  return isSuccess ? CONTRACT_FLOW_TONE.success : CONTRACT_FLOW_TONE.neutral;
};

const validStatus = (status: number): boolean =>
  Number.isInteger(status) && status >= MIN_STATUS_CODE && status <= MAX_STATUS_CODE;

const signature = (c: HttpContract): string => nonBlank([c.method.trim(), c.path.trim()]).join(' ');

export const httpForm: ContractFormDef<HttpContract> = {
  key: EDGE_TYPE.http,
  schema: HttpContractSchema,
  create: (ctx) => ({ id: ctx.newId(), form: EDGE_TYPE.http, method: HTTP_METHOD.GET, path: '' }),
  signature,
  outcomes(c) {
    const responses = coded(c);

    return {
      ok: responses.filter((r) => !isErrorResponse(r)).map((r) => String(r.status)),
      errors: responses.filter(isErrorResponse).map((r) => String(r.status)),
    };
  },
  flow(c) {
    const tags: ContractFlowTag[] = coded(c).map((r) => tag(String(r.status), toneOf(r.status)));

    return {
      request: {
        label: signature(c),
        dir: MESSAGE_DIRECTION.forward,
        dashed: false,
        stream: false,
      },
      arrows: mergeArrows([{ dir: MESSAGE_DIRECTION.backward, stream: false, tags }]),
    };
  },
  missing: (c) =>
    missingOf([
      ['method', c.method],
      ['path', c.path],
    ]),
  warnings(contract) {
    const responses = partsWithSteps(contract.responses ?? []);

    return [
      ...pathWarnings(contract),
      ...statusWarnings(responses),
      ...blocksWarnings([
        [['pathParams'], contract.pathParams],
        [['query'], contract.query],
        [['headers'], contract.headers],
        [['body'], contract.body],
        ...responses.flatMap(({ part, step }) => [
          [['responses', step, 'headers'], part.headers] as const,
          [['responses', step, 'body'], part.body] as const,
        ]),
      ]),
    ];
  },
  examples: (c) => nonBlank([c.example, ...(c.responses ?? []).map((r) => r.example)]),
};

function pathWarnings(contract: HttpContract): ContractWarning[] {
  const warnings: ContractWarning[] = [];
  const path = contract.path.trim();

  if (path !== '' && !path.startsWith('/')) {
    warnings.push({ code: CONTRACT_WARNING.pathNoSlash, path: ['path'] });
  }

  // FR-45: `{id}` in the path that the block of path parameters does not describe.
  const declared = new Set((contract.pathParams ?? []).map((param) => param.name.trim()));
  const seen = new Set<string>();

  for (const match of contract.path.matchAll(/\{[^{}]+\}/g)) {
    const param = match[0].slice(1, -1).trim();

    if (param === '' || declared.has(param) || seen.has(param)) {
      continue;
    }

    seen.add(param);
    warnings.push({
      code: CONTRACT_WARNING.pathParamUndeclared,
      path: ['path'],
      params: { name: param },
    });
  }

  return warnings;
}

/** A code outside 100…599 and a code that several responses have. */
function statusWarnings(responses: readonly PartWithStep<HttpResponse>[]): ContractWarning[] {
  const warnings: ContractWarning[] = [];
  const repeated = repeatedValues(responses.map(({ part }) => part.status));

  for (const { part: response, step } of responses) {
    if (response.status === undefined) {
      continue;
    }

    const at = ['responses', step, 'status'];

    if (!validStatus(response.status)) {
      warnings.push({
        code: CONTRACT_WARNING.statusRange,
        path: at,
        params: { status: response.status },
      });
    }

    if (repeated.has(response.status)) {
      warnings.push({
        code: CONTRACT_WARNING.duplicateStatus,
        path: at,
        params: { status: response.status },
      });
    }
  }

  return warnings;
}
