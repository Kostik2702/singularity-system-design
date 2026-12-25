import { z } from 'zod';
import { partAddresses, partStep } from '../part-step';
import type { HttpContract, HttpResponse } from '../types';
import type { ContractFormDef, ContractWarning, FlowTag, FlowTone } from './def';
import { commonShape, FieldSchema, HttpResponseSchema } from './parts';
import { blocksWarnings, mergeArrows, missingOf, nonBlank, tag } from './shared';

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

/** Responses that have a code, ascending by it; equal codes stay in the order they were added (FR-48). */
const coded = (c: HttpContract): (HttpResponse & { status: number })[] =>
  (c.responses ?? [])
    .filter((r): r is HttpResponse & { status: number } => r.status !== undefined)
    .sort((a, b) => a.status - b.status);

// FR-47: 400–599 are errors. Tone (ux.md §2.1): 2xx success, 1xx and 3xx neutral, from 400 danger.
const toneOf = (status: number): FlowTone =>
  status >= 400 ? 'danger' : status >= 200 && status < 300 ? 'success' : 'neutral';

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
      ok: responses.filter((r) => r.status < 400).map((r) => String(r.status)),
      errors: responses.filter((r) => r.status >= 400).map((r) => String(r.status)),
    };
  },
  flow(c) {
    const tags: FlowTag[] = coded(c).map((r) => tag(String(r.status), toneOf(r.status)));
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
    if (path !== '' && !path.startsWith('/')) out.push({ code: 'path_no_slash', path: ['path'] });
    // FR-45: `{id}` in the path that the block of path parameters does not describe.
    const declared = new Set((c.pathParams ?? []).map((p) => p.name.trim()));
    const seen = new Set<string>();
    for (const [, name] of c.path.matchAll(/\{([^{}]+)\}/g)) {
      const param = name!.trim();
      if (param === '' || declared.has(param) || seen.has(param)) continue;
      seen.add(param);
      out.push({ code: 'path_param_undeclared', path: ['path'], params: { name: param } });
    }
    const responses = c.responses ?? [];
    const sameStatus = new Map<number, number>();
    for (const r of responses) {
      if (r.status !== undefined) sameStatus.set(r.status, (sameStatus.get(r.status) ?? 0) + 1);
    }
    const steps = partAddresses(responses.map((r) => r.id)).map(partStep);
    for (const [i, r] of responses.entries()) {
      if (r.status === undefined) continue;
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
