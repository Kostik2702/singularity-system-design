import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionContractsContext } from '@/common/types/features/editor/session-contracts/session-contracts-context';
import { createEditorStore } from '@/editor/core/store';
import { contractsSchema } from '@/editor/core/test-support';
import { emptyContractsFile } from '@/model/contracts';
import { loadContracts, saveContracts } from '@/storage/projects';
import { readForExport } from './load';
import { writeContractsPart } from './write';
import { ContractsWriteError } from './write-error';

vi.mock('@/storage/projects', () => ({
  loadContracts: vi.fn(),
  saveContracts: vi.fn(),
  contractsFileOf: (file: string) => `${file}.contracts.json`,
}));

beforeEach(() => {
  vi.mocked(loadContracts).mockReset();
  vi.mocked(saveContracts).mockReset();
});

function sessionOf(schema = contractsSchema()) {
  const project = { dir: '/p', manifest: { schemas: [] } };

  return {
    storage: { join: (...parts: string[]) => parts.join('/') },
    queue: { project: () => project },
    store: createEditorStore(schema),
    schemaId: 'sch_1',
  } as unknown as SessionContractsContext;
}

function schemaWithOneIndexedContract() {
  const schema = contractsSchema();
  const edges = schema.edges.filter((edge) => edge.id === 'out');

  return { ...schema, edges };
}

describe('the export of contracts whose file is absent', () => {
  it('fails when the index of the schema promises one contract', async () => {
    vi.mocked(loadContracts).mockResolvedValue({ ok: true, value: { kind: 'absent' } });

    const result = await readForExport(sessionOf(schemaWithOneIndexedContract()));

    expect(result).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });
});

describe('an empty document that is asked to be kept as it lies', () => {
  it('is not written', async () => {
    const doc = emptyContractsFile('sch_1');

    await writeContractsPart(sessionOf(), { doc, isKept: true });

    expect(saveContracts).not.toHaveBeenCalled();
  });
});

describe('the marks of a refused write of the contracts', () => {
  const NOTHING_SEEN = undefined;

  it.each([
    ['project_mismatch', true],
    ['schema_mismatch', false],
  ] as const)('%s: the folder of another project is %s', (code, isForeign) => {
    const error = new ContractsWriteError({ code, path: '/p/x.json' }, NOTHING_SEEN);

    expect(error.isForeignProject).toBe(isForeign);
  });
});
