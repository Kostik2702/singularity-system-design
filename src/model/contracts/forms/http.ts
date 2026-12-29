import * as z from 'zod/mini';
import type {
  HttpContract,
  HttpResponse,
  CodedHttpResponse,
} from '../../../common/types/model/contracts/contract';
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
export const isFilledResponse = (r: HttpResponse): boolean =>
  r.status !== undefined ||
  !isBlank(r.description) ||
  (r.headers?.length ?? 0) > 0 ||
  (r.body?.length ?? 0) > 0 ||
  !isBlank(r.example);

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
  warnings(c) {
    const out: ContractWarning[] = [];
    const path = c.path.trim();

    if (path !== '' && !path.startsWith('/')) {
      out.push({ code: CONTRACT_WARNING.pathNoSlash, path: ['path'] });
    }

    // FR-45: `{id}` in the path that the block of path parameters does not describe.
    const declared = new Set((c.pathParams ?? []).map((p) => p.name.trim()));
    const seen = new Set<string>();

    for (const [, name] of c.path.matchAll(/\{([^{}]+)\}/g)) {
      const param = name!.trim();

      if (param === '' || declared.has(param) || seen.has(param)) {
        continue;
      }

      seen.add(param);
      out.push({
        code: CONTRACT_WARNING.pathParamUndeclared,
        path: ['path'],
        params: { name: param },
      });
    }

    const responses = c.responses ?? [];
    const sameStatus = new Map<number, number>();

    for (const r of responses) {
      if (r.status !== undefined) {
        sameStatus.set(r.status, (sameStatus.get(r.status) ?? 0) + 1);
      }
    }

    const steps = partAddresses(responses.map((r) => r.id)).map(partStep);

    for (const [i, r] of responses.entries()) {
      if (r.status === undefined) {
        continue;
      }

      const at = ['responses', steps[i]!, 'status'];

      if (!validStatus(r.status)) {
        out.push({ code: CONTRACT_WARNING.statusRange, path: at, params: { status: r.status } });
      }

      if (sameStatus.get(r.status)! > 1) {
        out.push({
          code: CONTRACT_WARNING.duplicateStatus,
          path: at,
          params: { status: r.status },
        });
      }
    }

    return [
      ...out,
      ...blocksWarnings([
        [['pathParams'], c.pathParams],
        [['query'], c.query],
        [['headers'], c.headers],
        [['body'], c.body],
        ...responses.flatMap((r, i) => [
          [['responses', steps[i]!, 'headers'], r.headers] as const,
          [['responses', steps[i]!, 'body'], r.body] as const,
        ]),
      ]),
    ];
  },
  examples: (c) => nonBlank([c.example, ...(c.responses ?? []).map((r) => r.example)]),
};
