import * as zod from 'zod/mini';
import type {
  HttpContract,
  HttpResponse,
  CodedHttpResponse,
} from '@/common/types/model/contracts/contract';
import type { PartWithStep } from '@/common/types/model/contracts/contract-path';
import type {
  ContractFormDefinition,
  ContractWarning,
  ContractFlowTag,
  ContractFlowTone,
} from '@/common/types/model/contracts/contract-form';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { CONTRACT_FLOW_TONE } from '@/common/constants/model/contracts/contract-flow-tone';
import { HTTP_METHOD } from '@/common/constants/model/contracts/http-method';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { CONTRACT_WARNING } from '@/common/constants/model/contracts/contract-warning';
import { partsWithSteps } from '@/model/contracts/part-step';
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

export const HttpContractSchema = zod.looseObject({
  ...commonShape(EDGE_TYPE.http),
  method: zod.string(),
  path: zod.string(),
  pathParams: OptionalFields,
  query: OptionalFields,
  headers: OptionalFields,
  contentType: OptionalText,
  body: OptionalFields,
  example: OptionalText,
  responses: zod.optional(zod.array(HttpResponseSchema)),
});

/** Equal codes stay in the order they were added, those without a code go last; the contract keeps its own. */
export function byStatus(responses: readonly HttpResponse[]): HttpResponse[] {
  return [...responses].sort((left, right) => {
    if (left.status === undefined || right.status === undefined) {
      return Number(left.status === undefined) - Number(right.status === undefined);
    }

    return left.status - right.status;
  });
}

function coded(contract: HttpContract): CodedHttpResponse[] {
  return byStatus(contract.responses ?? []).filter(
    (response): response is CodedHttpResponse => response.status !== undefined,
  );
}

/** The one border of the errors for the list, the detail and the export. */
export function isErrorResponse(response: Pick<HttpResponse, 'status'>): boolean {
  return response.status !== undefined && response.status >= FIRST_ERROR_STATUS_CODE;
}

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

export function toneOf(status: number): ContractFlowTone {
  if (isErrorResponse({ status })) {
    return CONTRACT_FLOW_TONE.danger;
  }

  const isSuccess = status >= FIRST_SUCCESS_STATUS_CODE && status < FIRST_REDIRECT_STATUS_CODE;

  return isSuccess ? CONTRACT_FLOW_TONE.success : CONTRACT_FLOW_TONE.neutral;
}

function isValidStatus(status: number): boolean {
  return Number.isInteger(status) && status >= MIN_STATUS_CODE && status <= MAX_STATUS_CODE;
}

function signature(contract: HttpContract): string {
  return nonBlank([contract.method.trim(), contract.path.trim()]).join(' ');
}

export const httpForm: ContractFormDefinition<HttpContract> = {
  key: EDGE_TYPE.http,
  schema: HttpContractSchema,
  create: (context) => ({
    id: context.newId(),
    form: EDGE_TYPE.http,
    method: HTTP_METHOD.GET,
    path: '',
  }),
  signature,
  outcomes(contract) {
    const responses = coded(contract);

    return {
      ok: responses
        .filter((response) => !isErrorResponse(response))
        .map((response) => String(response.status)),
      errors: responses.filter(isErrorResponse).map((response) => String(response.status)),
    };
  },
  flow(contract) {
    const tags: ContractFlowTag[] = coded(contract).map((response) =>
      tag(String(response.status), toneOf(response.status)),
    );

    return {
      request: {
        label: signature(contract),
        direction: MESSAGE_DIRECTION.forward,
        isDashed: false,
        isStream: false,
      },
      arrows: mergeArrows([{ direction: MESSAGE_DIRECTION.backward, isStream: false, tags }]),
    };
  },
  missing: (contract) =>
    missingOf([
      ['method', contract.method],
      ['path', contract.path],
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
  examples: (contract) =>
    nonBlank([contract.example, ...(contract.responses ?? []).map((response) => response.example)]),
};

function pathWarnings(contract: HttpContract): ContractWarning[] {
  const warnings: ContractWarning[] = [];
  const path = contract.path.trim();

  if (path !== '' && !path.startsWith('/')) {
    warnings.push({ code: CONTRACT_WARNING.pathNoSlash, path: ['path'] });
  }

  // `{id}` in the path that the path parameters do not describe
  const declared = new Set((contract.pathParams ?? []).map((parameter) => parameter.name.trim()));
  const seen = new Set<string>();

  for (const match of contract.path.matchAll(/\{[^{}]+\}/g)) {
    const parameterName = match[0].slice(1, -1).trim();

    if (parameterName === '' || declared.has(parameterName) || seen.has(parameterName)) {
      continue;
    }

    seen.add(parameterName);
    warnings.push({
      code: CONTRACT_WARNING.pathParamUndeclared,
      path: ['path'],
      params: { name: parameterName },
    });
  }

  return warnings;
}

function statusWarnings(responses: readonly PartWithStep<HttpResponse>[]): ContractWarning[] {
  const warnings: ContractWarning[] = [];
  const repeated = repeatedValues(responses.map(({ part }) => part.status));

  for (const { part: response, step } of responses) {
    if (response.status === undefined) {
      continue;
    }

    const at = ['responses', step, 'status'];

    if (!isValidStatus(response.status)) {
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
