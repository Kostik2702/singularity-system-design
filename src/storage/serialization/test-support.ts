import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { HTTP_METHOD } from '@/common/constants/model/http-method';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { CONTRACT_FORM_WRITE_KEYS } from '@/model';

/** mulberry32: a small seeded generator, the same numbers on every run. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;

    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  'account',
  'balance',
  'checkout',
  'currency',
  'customer',
  'invoice',
  'token',
] as const;
const METHODS = [
  HTTP_METHOD.GET,
  HTTP_METHOD.POST,
  HTTP_METHOD.PUT,
  HTTP_METHOD.PATCH,
  HTTP_METHOD.DELETE,
] as const;

/**
 * The shape of PERF500-C of S0 (docs/measurements/contracts-s0.md, section 2): 700 edges, 5 HTTP contracts
 * on each, 10 body fields, an example of 20 lines in the response; about 14 MB of text.
 */
export function perf500Contracts(): ContractsFile {
  const random = seeded(0x5eed0490);
  const pick = <Item>(xs: readonly Item[]): Item => xs[Math.floor(random() * xs.length)]!;
  const token = (): string => Math.floor(random() * 0x7fffffff).toString(36);
  const edges: Record<string, unknown[]> = {};

  for (let edgeNumber = 1; edgeNumber <= 700; edgeNumber++) {
    edges[`e_${edgeNumber}`] = Array.from({ length: 5 }, (_, contractIndex) => {
      const resource = pick(WORDS);

      return {
        id: `c_${edgeNumber}_${contractIndex}`,
        form: EDGE_TYPE.http,
        title: `${pick(METHODS)} ${resource} ${token()}`,
        method: pick(METHODS),
        path: `/api/v1/${resource}/{id}/${pick(WORDS)}`,
        body: Array.from({ length: 10 }, (_, fieldIndex) => ({
          id: `p_${edgeNumber}_${contractIndex}_${fieldIndex}`,
          name: `${pick(WORDS)}_${fieldIndex}`,
          type: 'string',
          required: random() < 0.6,
          description: `The ${pick(WORDS)} of the ${pick(WORDS)} ${token()}, as the caller sends it`,
        })),
        responses: [
          {
            status: 200,
            description: `The ${resource} was accepted`,
            example: Array.from(
              { length: 20 },
              (_, lineIndex) =>
                `  "${pick(WORDS)}_${lineIndex}": "${token()}-${token()}-${token()}-${token()}",`,
            ).join('\n'),
          },
          { status: 422, description: 'The request body was rejected', example: '' },
        ],
      };
    });
  }

  return { formatVersion: 1, schemaId: 'sch_perf500', edges };
}

const FORMS = Object.keys(CONTRACT_FORM_WRITE_KEYS) as ContractFormKey[];
const STRINGS = ['', 'a', 'Привіт', 'tab\tquote"back\\slash', 'line\nbreak', ' \u0000\u001f', '😀'];

function jsonScalar(random: () => number): unknown {
  const pickedScalar = random();

  if (pickedScalar < 0.3) {
    return STRINGS[Math.floor(random() * STRINGS.length)];
  }

  if (pickedScalar < 0.5) {
    return Math.floor(random() * 2000) - 1000;
  }

  if (pickedScalar < 0.6) {
    return random() * 1e6;
  }

  if (pickedScalar < 0.7) {
    return random() < 0.5;
  }

  if (pickedScalar < 0.8) {
    return null;
  }

  if (pickedScalar < 0.9) {
    return undefined;
  }

  return -0;
}

/** A random JSON value: scalars, nested arrays and objects with keys in no good order, integer-like ones too. */
function jsonValue(random: () => number, depth: number): unknown {
  const roll = random();

  if (depth <= 0 || roll < 0.45) {
    return jsonScalar(random);
  }

  if (roll < 0.7) {
    return Array.from({ length: Math.floor(random() * 4) }, () => jsonValue(random, depth - 1));
  }

  const record: Record<string, unknown> = {};
  const names = ['z', 'a', '10', '9', 'B', 'é', 'k_1', ''];

  for (let i = Math.floor(random() * 5); i > 0; i--) {
    record[names[Math.floor(random() * names.length)]!] = jsonValue(random, depth - 1);
  }

  return record;
}

function randomContract(random: () => number, id: string): unknown {
  const roll = random();

  if (roll < 0.04) {
    // not a contract at all: kept as it came
    return jsonValue(random, 2);
  }

  if (roll < 0.1) {
    return { id, form: 'unknown-form', extra: jsonValue(random, 2) };
  }

  const form = FORMS[Math.floor(random() * FORMS.length)]!;
  const contract: Record<string, unknown> = { id, form };

  for (const key of CONTRACT_FORM_WRITE_KEYS[form]) {
    if (key === 'id' || key === 'form' || random() < 0.35) {
      continue;
    }

    contract[key] = jsonValue(random, 3);
  }

  for (let i = Math.floor(random() * 3); i > 0; i--) {
    contract[`x_${Math.floor(random() * 20)}`] = jsonValue(random, 2);
  }

  return contract;
}

/** A contracts document of random shape: every form, unknown forms and keys, damaged parts, unordered edge ids. */
export function randomContractsFile(seed: number): ContractsFile {
  const random = seeded(seed);
  const edges: Record<string, unknown> = {};

  for (let edgeNumber = Math.floor(random() * 40); edgeNumber > 0; edgeNumber--) {
    const edgeId = `e_${Math.floor(random() * 1000)}${random() < 0.1 ? 'Ё' : ''}`;

    edges[edgeId] =
      random() < 0.05
        ? jsonValue(random, 2)
        : Array.from({ length: Math.floor(random() * 5) }, (_, i) =>
            randomContract(random, `c_${edgeNumber}_${i}`),
          );
  }

  const doc: Record<string, unknown> = { formatVersion: 1, schemaId: `sch_${seed}`, edges };

  if (random() < 0.3) {
    doc['z_unknown'] = jsonValue(random, 2);
  }

  if (random() < 0.2) {
    doc['10'] = jsonValue(random, 2);
  }

  return doc as unknown as ContractsFile;
}
