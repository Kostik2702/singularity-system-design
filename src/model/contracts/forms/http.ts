import * as z from 'zod/mini';
import type {
  HttpContract,
  HttpResponse,
  CodedHttpResponse,
} from '../../../common/types/model/contracts/contract';
import type { ContractPathStep } from '../../../common/types/model/contracts/required';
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
import { partAddresses, partStep } from '../part-step';
import { commonShape, HttpResponseSchema, OptionalText, OptionalFields } from './parts';
import { blocksWarnings, isBlank, mergeArrows, missingOf, nonBlank, tag } from './shared';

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
  r.status !== undefined && r.status >= 400;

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

  return status >= 200 && status < 300 ? CONTRACT_FLOW_TONE.success : CONTRACT_FLOW_TONE.neutral;
};

const validStatus = (status: number): boolean =>
  Number.isInteger(status) && status >= 100 && status <= 599;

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
    const responses = contract.responses ?? [];
    const steps = partAddresses(responses.map((response) => response.id)).map(partStep);

    return [
      ...pathWarnings(contract),
      ...statusWarnings(responses, steps),
      ...blocksWarnings([
        [['pathParams'], contract.pathParams],
        [['query'], contract.query],
        [['headers'], contract.headers],
        [['body'], contract.body],
        ...responses.flatMap((response, i) => [
          [['responses', steps[i]!, 'headers'], response.headers] as const,
          [['responses', steps[i]!, 'body'], response.body] as const,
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

  for (const [, name] of contract.path.matchAll(/\{([^{}]+)\}/g)) {
    const param = name!.trim();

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

/** A code outside 100…599 and a code that several responses have; `steps` name the responses in the paths. */
function statusWarnings(
  responses: readonly HttpResponse[],
  steps: readonly ContractPathStep[],
): ContractWarning[] {
  const warnings: ContractWarning[] = [];
  const statusCounts = countStatuses(responses);

  for (const [i, response] of responses.entries()) {
    if (response.status === undefined) {
      continue;
    }

    const at = ['responses', steps[i]!, 'status'];

    if (!validStatus(response.status)) {
      warnings.push({
        code: CONTRACT_WARNING.statusRange,
        path: at,
        params: { status: response.status },
      });
    }

    if (statusCounts.get(response.status)! > 1) {
      warnings.push({
        code: CONTRACT_WARNING.duplicateStatus,
        path: at,
        params: { status: response.status },
      });
    }
  }

  return warnings;
}

function countStatuses(responses: readonly HttpResponse[]): Map<number, number> {
  const counts = new Map<number, number>();

  for (const response of responses) {
    if (response.status !== undefined) {
      counts.set(response.status, (counts.get(response.status) ?? 0) + 1);
    }
  }

  return counts;
}
