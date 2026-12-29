import { z } from 'zod';
import type { HttpContract, HttpResponse } from '../../../common/types/model/contracts/contract';
import type {
  ContractFormDef,
  ContractWarning,
  ContractFlowTag,
  ContractFlowTone,
} from '../../../common/types/model/contracts/contract-form';
import { partAddresses, partStep } from '../part-step';
import { commonShape, FieldSchema, HttpResponseSchema } from './parts';
import { blocksWarnings, isBlank, mergeArrows, missingOf, nonBlank, tag } from './shared';

export const HttpContractSchema = z.looseObject({
  ...commonShape('http'),
  method: z.string(),
  path: z.string(),
  pathParams: z.array(FieldSchema).optional(),
  query: z.array(FieldSchema).optional(),
  headers: z.array(FieldSchema).optional(),
  contentType: z.string().optional(),
  body: z.array(FieldSchema).optional(),
  example: z.string().optional(),
  responses: z.array(HttpResponseSchema).optional(),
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

const coded = (c: HttpContract): (HttpResponse & { status: number })[] =>
  byStatus(c.responses ?? []).filter(
    (r): r is HttpResponse & { status: number } => r.status !== undefined,
  );

/** The one border of the errors for the list, the detail and the export: a code from 400 on (FR-47). */
export const isErrorResponse = (r: { status?: number }): boolean =>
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
    return 'danger';
  }

  return status >= 200 && status < 300 ? 'success' : 'neutral';
};

const validStatus = (status: number): boolean =>
  Number.isInteger(status) && status >= 100 && status <= 599;

const signature = (c: HttpContract): string => nonBlank([c.method.trim(), c.path.trim()]).join(' ');

export const httpForm: ContractFormDef<HttpContract> = {
  key: 'http',
  schema: HttpContractSchema,
  create: (ctx) => ({ id: ctx.newId(), form: 'http', method: 'GET', path: '' }),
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
      request: { label: signature(c), dir: 'forward', dashed: false, stream: false },
      arrows: mergeArrows([{ dir: 'backward', stream: false, tags }]),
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
      out.push({ code: 'path_no_slash', path: ['path'] });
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
      out.push({ code: 'path_param_undeclared', path: ['path'], params: { name: param } });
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
        out.push({ code: 'status_range', path: at, params: { status: r.status } });
      }

      if (sameStatus.get(r.status)! > 1) {
        out.push({ code: 'duplicate_status', path: at, params: { status: r.status } });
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
