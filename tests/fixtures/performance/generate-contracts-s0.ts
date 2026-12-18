// Генератор фикстуры S0 (SSD-459): пара PERF500-C — схема PERF500 с индексом `contractCount: 5` у каждой
// связи и приближённый файл контрактов C: у каждой связи 5 HTTP-контрактов, у каждого 10 полей в теле и
// пример ответа из 20 строк (требования §6, архитектура 5.2). Форма C приближённая: окончательный формат
// появится в CT-01, генератор переписывает CT-T7.
// Запуск: npx tsx tests/fixtures/performance/generate-contracts-s0.ts [каталог]
// Файлы пишутся в `test-results/contracts-s0/` (каталог в .gitignore): ≈ 14 МБ в git не попадают.
// Детерминирован: фиксированное зерно, никаких дат и случайных чисел. Ничего не импортирует из src.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const BIG_FILE = new URL('big-500-700.schema.json', import.meta.url);

export const CONTRACTS_PER_EDGE = 5;
export const FIELDS_PER_CONTRACT = 10;
export const EXAMPLE_LINES = 20;
export const DEFAULT_OUT_DIR = 'test-results/contracts-s0';

/** mulberry32: маленький детерминированный генератор, зерно фиксировано. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const TYPES = ['string', 'integer', 'number', 'boolean', 'string', 'string'] as const;
const WORDS = [
  'account',
  'balance',
  'checkout',
  'currency',
  'customer',
  'delivery',
  'invoice',
  'inventory',
  'session',
  'shipment',
  'subscription',
  'tenant',
  'token',
  'warehouse',
] as const;

type Sheet = {
  edges: Array<{ id: string; [key: string]: unknown }>;
  [key: string]: unknown;
};

export type Perf500C = {
  /** Файл схемы: PERF500 с `contractCount: 5` последним ключом каждой связи, компактный JSON как у эталона. */
  schema: string;
  /** Файл контрактов, канонический текст (отступ 2, LF, перевод строки в конце). */
  contracts: string;
  contractTotal: number;
};

/** Эталон PERF500 без изменений: текст файла `big-500-700.schema.json`. */
export function perf500Text(): string {
  return readFileSync(BIG_FILE, 'utf8');
}

export function buildPerf500C(): Perf500C {
  const sheet = JSON.parse(perf500Text()) as Sheet;
  const rand = rng(0x5eed0459);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const token = (): string => Math.floor(rand() * 0x7fffffff).toString(36);

  const edges: Record<string, unknown[]> = {};
  let total = 0;
  for (const edge of sheet.edges) {
    const list: unknown[] = [];
    for (let k = 0; k < CONTRACTS_PER_EDGE; k++) {
      const resource = pick(WORDS);
      const body = Array.from({ length: FIELDS_PER_CONTRACT }, (_, f) => ({
        id: `p_${edge.id.slice(2)}_${k}_${f}`,
        name: `${pick(WORDS)}_${f}`,
        type: pick(TYPES),
        required: rand() < 0.6,
        description: `The ${pick(WORDS)} of the ${pick(WORDS)} ${token()}, as the caller sends it`,
      }));
      const example = Array.from(
        { length: EXAMPLE_LINES },
        (_, l) => `  "${pick(WORDS)}_${l}": "${token()}-${token()}-${token()}-${token()}",`,
      ).join('\n');
      list.push({
        id: `c_${edge.id.slice(2)}_${k}`,
        form: 'http',
        title: `${pick(METHODS)} ${resource} ${token()}`,
        method: pick(METHODS),
        path: `/api/v1/${resource}/{id}/${pick(WORDS)}`,
        body,
        responses: [
          { status: 200, description: `The ${resource} was accepted`, example },
          { status: 422, description: 'The request body was rejected', example: '' },
        ],
      });
      total++;
    }
    edges[edge.id] = list;
  }

  const contracts = {
    formatVersion: 1,
    schemaId: sheet['id'],
    edges,
  };
  const indexed = {
    ...sheet,
    edges: sheet.edges.map((e) => ({ ...e, contractCount: CONTRACTS_PER_EDGE })),
  };
  return {
    schema: JSON.stringify(indexed),
    contracts: `${JSON.stringify(contracts, null, 2)}\n`,
    contractTotal: total,
  };
}

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** Пишет пару файлов в каталог и возвращает пути и контрольные суммы. */
export function writePerf500C(outDir: string = DEFAULT_OUT_DIR) {
  const pair = buildPerf500C();
  mkdirSync(outDir, { recursive: true });
  const schemaPath = join(outDir, 'perf500-c.schema.json');
  const contractsPath = join(outDir, 'perf500-c.contracts.json');
  writeFileSync(schemaPath, pair.schema);
  writeFileSync(contractsPath, pair.contracts);
  return {
    schemaPath,
    contractsPath,
    schemaSha: sha256(pair.schema),
    contractsSha: sha256(pair.contracts),
    schemaBytes: Buffer.byteLength(pair.schema),
    contractsBytes: Buffer.byteLength(pair.contracts),
    contractTotal: pair.contractTotal,
  };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(writePerf500C(process.argv[2] ?? DEFAULT_OUT_DIR), null, 2));
}
