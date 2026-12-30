// Expected volumes are written here by hand from docs/contracts/architecture.md, not taken from the generator; the
// format of the contracts file is checked by the product code.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import {
  createProject,
  createSchema,
  loadContracts,
  loadSchema,
  openProject,
} from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization/serialize';
import { chainMessages, contractsOf, formOfEdgeType, syncContractCounts } from '@/model/contracts';
import { readEdgeContracts } from '@/model/contracts/forms';
import {
  buildFixture,
  DEFAULT_OUT_DIR,
  FIXTURES,
  fixturePaths,
  perf500Text,
  sha256,
  writeFixture,
  type FixtureName,
} from './generate-contracts';

const NOW = { now: () => new Date('2026-12-19T12:00:00.000Z') };

/** The expected volumes, see docs/contracts/architecture.md */
const EXPECTED: Record<
  Exclude<FixtureName, 'PERF500'>,
  {
    edges: number;
    perEdge: number;
    /** Contracts of HOT_EDGE when they differ from perEdge */
    hot?: number;
    total: number;
    big?: { fields: number; lines: number };
  }
> = {
  'PERF500-C': { edges: 700, perEdge: 5, total: 3500 },
  'PERF500-C50': { edges: 700, perEdge: 5, hot: 50, total: 3545 },
  'PERF500-C1': { edges: 1, perEdge: 5, total: 5 },
  EDGE200: { edges: 1, perEdge: 200, total: 200, big: { fields: 50, lines: 1000 } },
  HEAVY1: { edges: 1, perEdge: 500, total: 500 },
};

type IdentifiedContract = Record<string, unknown> & { id: string; form: string };
type List = Array<{ id: string; name: string; type: string }>;

/**
 * The test's own table of the main list and example of every form, written from the model types, not from the generator
 */
function mainOf(contract: IdentifiedContract): { list: List; example: string } {
  const at = (value: unknown, key: string) => (value as Record<string, unknown>)[key];

  switch (contract.form) {
    case 'http':
      return { list: contract['body'] as List, example: contract['example'] as string };
    case 'websocket':
      return {
        list: at(contract['message'], 'fields') as List,
        example: at(contract['message'], 'example') as string,
      };
    case 'grpc':
      return {
        list: at(contract['request'], 'fields') as List,
        example: at(contract['request'], 'example') as string,
      };
    case 'async':
      return { list: contract['payload'] as List, example: contract['example'] as string };
    case 'data':
      return { list: contract['data'] as List, example: contract['example'] as string };
    case 'generic':
      return { list: contract['input'] as List, example: contract['inputExample'] as string };
    default:
      throw new Error(`form ${contract.form}`);
  }
}

/** Puts the pair into a fresh project of the product storage and reads it with the product code */
async function loadThroughProduct(name: FixtureName) {
  const storage = new MemoryStorage();
  const created = await createProject(storage, { root: '/projects', name: 'Big' }, NOW);

  if (!created.ok) {
    throw new Error(JSON.stringify(created.error));
  }

  const withSchema = await createSchema(
    { adapter: storage, project: created.value },
    'Overview',
    NOW,
  );

  if (!withSchema.ok) {
    throw new Error(JSON.stringify(withSchema.error));
  }

  const id = withSchema.value.schema.id;
  const entry = withSchema.value.project.manifest.schemas.find(
    (listedEntry) => listedEntry.id === id,
  )!;
  const pair = buildFixture(name, id);
  const schemaPath = storage.join(created.value.dir, entry.file);

  await storage.writeText(schemaPath, pair.schema);

  if (pair.contracts !== null) {
    await storage.writeText(schemaPath.replace(/\.json$/, '.contracts.json'), pair.contracts);
  }

  const project = await openProject(storage, created.value.dir);

  if (!project.ok) {
    throw new Error(JSON.stringify(project.error));
  }

  const schema = await loadSchema(storage, project.value, id);
  const contracts = await loadContracts({ adapter: storage, project: project.value }, id);

  return { pair, id, schema, contracts };
}

const dirs: string[] = [];

afterAll(() => {
  for (const folder of dirs) {
    rmSync(folder, { recursive: true, force: true });
  }
});

const sizes: string[] = [];

afterAll(() => console.log(`SSD608 sizes\n${sizes.join('\n')}`));

type PairName = Exclude<FixtureName, 'PERF500'>;

interface Sizes {
  fields: number;
  lines: number;
}

const USUAL_SIZE: Sizes = { fields: 10, lines: 20 };
const loaded = new Map<PairName, ReturnType<typeof loadPair>>();

async function loadPair(name: PairName) {
  const { pair, id, schema, contracts } = await loadThroughProduct(name);

  expect(schema.ok, JSON.stringify(!schema.ok && schema.error)).toBe(true);
  expect(contracts.ok, JSON.stringify(!contracts.ok && contracts.error)).toBe(true);

  if (!schema.ok || !contracts.ok || contracts.value.kind !== 'ours') {
    throw new Error(`the contracts were read as ${JSON.stringify(contracts)}`);
  }

  const sheet: SchemaFile = schema.value;

  return { pair, id, sheet, doc: contracts.value.doc };
}

// Loading a pair takes seconds and no test changes what it gets, so the tests share one load
function readPair(name: PairName) {
  const pair = loaded.get(name) ?? loadPair(name);

  loaded.set(name, pair);

  return pair;
}

type Doc = Awaited<ReturnType<typeof loadPair>>['doc'];

function indexed(sheet: SchemaFile) {
  return sheet.edges.filter((edge) => 'contractCount' in edge);
}

function knownContracts(doc: Doc, edgeId: string): IdentifiedContract[] {
  return readEdgeContracts(doc, edgeId).map((result, index) => {
    expect(
      result.isKnown,
      `${edgeId}[${index}] ${JSON.stringify(!result.isKnown && result.reason)}`,
    ).toBe(true);

    return (result as unknown as { contract: IdentifiedContract }).contract;
  });
}

function expectForms(doc: Doc, edge: SchemaFile['edges'][number]): void {
  if (!('contractCount' in edge)) {
    return;
  }

  for (const contract of knownContracts(doc, edge.id)) {
    expect(contract.form, `${edge.id} of type ${edge.type}`).toBe(formOfEdgeType(edge.type));
  }
}

function expectedCount(want: { perEdge: number; hot?: number }, isHot: boolean): number {
  return isHot ? (want.hot ?? want.perEdge) : want.perEdge;
}

function expectSizes(contract: IdentifiedContract, want: Sizes, at: string): void {
  const { list, example } = mainOf(contract);

  expect(list, `${at} field count`).toHaveLength(want.fields);
  expect(example.split('\n'), `${at} example line count`).toHaveLength(want.lines);
  expect(new Set(list.map((field) => field.id)).size).toBe(list.length);
}

function withoutCounts(schema: string, id: string): string {
  return schema
    .replace(/,\n {6}"contractCount": \d+\n/g, '\n')
    .replace(/, "contractCount": \d+ \}/g, ' }')
    .replace(`"id": ${JSON.stringify(id)},`, '"id": "sch_big500",');
}

interface Raw200Contract {
  id: string;
  form: string;
  body: Array<{ id: string }>;
  example: string;
  responses: Array<{ id: string; status: number; description: string }>;
}

interface Raw200 {
  edges: Record<string, Raw200Contract[]>;
}

function edge200List(): Raw200Contract[] {
  return (JSON.parse(buildFixture('EDGE200').contracts!) as Raw200).edges['e_000']!;
}

function isHttpStatus(status: number): boolean {
  return Number.isInteger(status) && status >= 100 && status <= 599;
}

function expectDistinctResponses({ responses }: Raw200Contract): void {
  expect(responses).toHaveLength(20);
  expect(new Set(responses.map((response) => response.status)).size).toBe(20);
  expect(new Set(responses.map((response) => response.description)).size).toBe(20);
  expect(new Set(responses.map((response) => response.id)).size).toBe(20);

  for (const response of responses) {
    expect(isHttpStatus(response.status), response.id).toBe(true);
  }
}

describe('generator of S+C pairs', () => {
  it.each(FIXTURES)(
    '%s: two generations are equal byte for byte (in memory and on disk)',
    (name) => {
      // Compare hashes, not strings: a diff of two different 12 MB strings hangs the runner
      const first = buildFixture(name);
      const second = buildFixture(name);

      expect(sha256(second.schema)).toBe(sha256(first.schema));
      expect(second.contracts === null ? null : sha256(second.contracts)).toBe(
        first.contracts === null ? null : sha256(first.contracts),
      );
      const firstDir = mkdtempSync(join(tmpdir(), 'ssd608-a-'));
      const secondDir = mkdtempSync(join(tmpdir(), 'ssd608-b-'));

      dirs.push(firstDir, secondDir);
      const firstFixture = writeFixture(name, firstDir);
      const secondFixture = writeFixture(name, secondDir);
      const fileSha = (path: string) => sha256(readFileSync(path, 'utf8'));

      expect(fileSha(secondFixture.schemaPath)).toBe(fileSha(firstFixture.schemaPath));
      expect(secondFixture.schemaSha).toBe(firstFixture.schemaSha);
      expect(secondFixture.contractsSha).toBe(firstFixture.contractsSha);
      // Control: the hash is of the file on disk and of what is in memory, not of nothing
      expect(fileSha(firstFixture.schemaPath)).toBe(firstFixture.schemaSha);
      expect(firstFixture.schemaSha).toBe(sha256(first.schema));

      if (firstFixture.contractsPath !== null) {
        expect(fileSha(secondFixture.contractsPath!)).toBe(fileSha(firstFixture.contractsPath));
        expect(fileSha(firstFixture.contractsPath)).toBe(firstFixture.contractsSha);
        expect(firstFixture.contractsSha).toBe(sha256(first.contracts!));
      }

      sizes.push(
        `${name}: S ${firstFixture.schemaBytes} B, C ${firstFixture.contractsBytes} B (одной строкой ${firstFixture.compactBytes} B), контрактов ${firstFixture.contractTotal}, sha S ${firstFixture.schemaSha.slice(0, 12)} C ${firstFixture.contractsSha?.slice(0, 12) ?? '-'}`,
      );
    },
  );

  it('determinism control: another schema id and another fixture give other bytes', () => {
    const hashOf = (name: FixtureName, id?: string) => sha256(buildFixture(name, id).contracts!);

    expect(hashOf('PERF500-C1', 'sch_other')).not.toBe(hashOf('PERF500-C1'));
    expect(hashOf('PERF500-C1')).not.toBe(hashOf('HEAVY1'));
  });

  it('PERF500 matches the reference byte for byte, with no index and no contracts file', () => {
    const pair = buildFixture('PERF500');

    expect(pair.schema).toBe(perf500Text());
    expect(pair.contracts).toBeNull();
    expect(pair.schema).not.toContain('contractCount');
  });

  const PAIRS = Object.keys(EXPECTED) as PairName[];

  it.each(PAIRS)(
    '%s: loaded by the product, forms match edge types, the index is consistent, sizes are as required',
    async (name) => {
      const { id, pair, sheet, doc } = await readPair(name);

      expect(doc.schemaId).toBe(id);
      // Canonical text: the product would write exactly these bytes
      expect(sha256(serializeContracts(doc))).toBe(sha256(pair.contracts!));

      for (const edge of sheet.edges) {
        expectForms(doc, edge);
      }
    },
    120_000,
  );

  it.each(PAIRS)(
    '%s: the index in the schema equals the number of contracts in the file',
    async (name) => {
      const want = EXPECTED[name];
      const { sheet, doc } = await readPair(name);
      const synced = structuredClone(sheet);

      // The product's own reconciliation changes nothing on a consistent pair
      syncContractCounts(synced, doc);

      // By hand as well: a link without contracts has no count in the schema and no entry in the contracts file
      expect(synced).toEqual(sheet);
      expect(indexed(sheet)).toHaveLength(want.edges);
      expect(Object.keys(doc.edges)).toHaveLength(want.edges);

      for (const edge of sheet.edges) {
        expect(edge.contractCount ?? 0, edge.id).toBe(contractsOf(doc, edge.id).length);
      }
    },
    120_000,
  );

  it.each(PAIRS)(
    '%s: the number of contracts and the sizes of their lists and examples',
    async (name) => {
      const want = EXPECTED[name];
      const { pair, sheet, doc } = await readPair(name);
      let total = 0;
      let big = 0;

      for (const edge of indexed(sheet)) {
        const contracts = knownContracts(doc, edge.id);

        expect(contracts).toHaveLength(expectedCount(want, edge.id === pair.hot.edgeId));

        for (const [index, contract] of contracts.entries()) {
          const isBig = want.big !== undefined && index === 0;

          expectSizes(contract, isBig ? want.big! : USUAL_SIZE, `${edge.id}[${index}]`);
          big += isBig ? 1 : 0;
          total++;
        }
      }

      expect(total).toBe(want.total);
      expect(pair.contractTotal).toBe(want.total);
      expect(big).toBe(want.big === undefined ? 0 : 1);
    },
    120_000,
  );

  it.each(PAIRS)(
    '%s: which contract forms the pair holds',
    async (name) => {
      const { pair, sheet, doc } = await readPair(name);
      const forms = indexed(sheet).flatMap((edge) =>
        knownContracts(doc, edge.id).map((contract) => contract.form),
      );
      const formsSeen = [...new Set(forms)];

      if (name === 'PERF500-C' || name === 'PERF500-C50') {
        expect(formsSeen.sort()).toEqual(['async', 'data', 'generic', 'grpc', 'http', 'websocket']);
      } else {
        expect(formsSeen).toEqual(['http']); // The single link with contracts is an HTTP one
        expect(indexed(sheet)[0]!.id).toBe(pair.hot.edgeId);
      }
    },
    120_000,
  );

  it.each(PAIRS)(
    '%s: the schema without the index and the schema id equals the reference',
    async (name) => {
      const { pair, id } = await readPair(name);
      const source = JSON.parse(perf500Text()) as SchemaFile;
      const stripped = JSON.parse(pair.schema) as SchemaFile;

      // Apart from the counts and the schema id, the reference is unchanged
      for (const edge of stripped.edges) {
        delete edge.contractCount;
      }

      expect({ ...stripped, id: source.id }).toEqual(source);
      // And the bytes: without the inserted counts and with the old id it is exactly the reference text
      expect(sha256(withoutCounts(pair.schema, id))).toBe(sha256(perf500Text()));
    },
    120_000,
  );

  // The numbers come from the parsed text of the generated contracts file, not from the constants of the generator
  it('EDGE200: the big contract has 20 responses, 50 body fields, an example of ≥ 1000 lines and ≥ 100 KB; others plain', () => {
    const big = edge200List()[0]!;

    expect(big.form).toBe('http');
    expectDistinctResponses(big);
    expect(big.body).toHaveLength(50);
    expect(big.example.split('\n').length).toBeGreaterThanOrEqual(1000);
    expect(Buffer.byteLength(big.example)).toBeGreaterThanOrEqual(100 * 1024);
  });

  it('EDGE200: the other 199 contracts are of the usual size', () => {
    const list = edge200List();
    const rest = list.slice(1);
    // The same measure on an ordinary pair gives small numbers, so the large ones above mean something
    const small = (JSON.parse(buildFixture('PERF500-C1').contracts!) as Raw200).edges['e_000']![0]!;

    expect(list).toHaveLength(200);
    expect(rest).toHaveLength(199);

    for (const contract of rest) {
      expect(contract.responses, contract.id).toHaveLength(2);
      expect(contract.body, contract.id).toHaveLength(10);
      expect(contract.example.split('\n'), contract.id).toHaveLength(20);
    }

    expect(small.responses).toHaveLength(2);
    expect(Buffer.byteLength(small.example)).toBeLessThan(100 * 1024);
  });

  // These hashes pin the bytes of fixtures that measurements compare between runs
  it.each([
    ['PERF500', '370742ce5bf6', null],
    ['PERF500-C', 'a6c21d200651', 'c05b4821a4c1'],
    ['PERF500-C1', '1422c132054c', 'f557a75e33d4'],
    ['HEAVY1', 'c3026a70e9b3', 'e3870cde1ba1'],
    ['EDGE200', '6985189e508c', null],
    ['PERF500-C50', 'e8261c758dfd', '902c3ea5bab6'],
  ] as const)(
    '%s: the schema (and the contracts file, except for EDGE200) is byte for byte unchanged',
    (name, schemaSha, contractsSha) => {
      const pair = buildFixture(name);

      expect(sha256(pair.schema).slice(0, 12)).toBe(schemaSha);

      if (contractsSha !== null) {
        expect(sha256(pair.contracts!).slice(0, 12)).toBe(contractsSha);
      }
    },
  );

  // The numbers are counted by hand. The hash of everything outside the two chain links was taken before they got
  // shared messages: same keys, same indent.
  it('PERF500-C50: the e_045 + e_501 chain has five shared messages, the other edges are unchanged', async () => {
    const { schema, contracts } = await loadThroughProduct('PERF500-C50');

    if (!schema.ok || !contracts.ok || contracts.value.kind !== 'ours') {
      throw new Error('the contracts were not read');
    }

    const doc = contracts.value.doc;
    const chain = chainMessages(schema.value, doc, {
      kind: 'chain',
      queueId: 'n_046',
      edges: ['e_045', 'e_501'],
    });

    expect(chain.items).toHaveLength(5);
    expect(chain.conflicts).toBe(0);
    expect(new Set(chain.items.map((item) => item.key.name)).size).toBe(5);
    expect(chain.items.map((item) => [item.publisher.edgeId, item.reader.edgeId])).toEqual(
      Array(5).fill(['e_501', 'e_045']),
    );
    expect(contractsOf(doc, 'e_045')).toHaveLength(5);
    expect(contractsOf(doc, 'e_501')).toHaveLength(5);
    expect(contractsOf(doc, 'e_000')).toHaveLength(50);
    const rest = JSON.parse(buildFixture('PERF500-C50').contracts!) as {
      edges: Record<string, unknown>;
    };

    delete rest.edges['e_045'];
    delete rest.edges['e_501'];
    expect(sha256(JSON.stringify(rest, null, 2)).slice(0, 12)).toBe('7d7d63888c4d');
  }, 120_000);

  it('the default output directory is listed in .gitignore', () => {
    const { contractsPath } = fixturePaths('PERF500-C', DEFAULT_OUT_DIR);
    const out = execFileSync('git', ['check-ignore', contractsPath], { encoding: 'utf8' });

    expect(out.trim()).toBe(contractsPath);
  });
});
