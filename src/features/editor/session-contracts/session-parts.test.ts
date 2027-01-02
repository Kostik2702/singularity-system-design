import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionContractsContext } from '@/common/types/features/editor/session-contracts/session-contracts-context';
import { createEditorStore } from '@/editor/core/store';
import { contractsSchema } from '@/editor/core/test-support';
import { emptyContractsFile } from '@/model/contracts';
import { loadContracts, saveContracts, setAsideContracts } from '@/storage/projects';
import { keepForLater, tellAside } from './aside';
import { readForExport } from './load';
import { startContractsOver } from './start-over';
import { writeContractsPart } from './write';
import { ContractsWriteError } from './write-error';

vi.mock('@/storage/projects', () => ({
  loadContracts: vi.fn(),
  saveContracts: vi.fn(),
  setAsideContracts: vi.fn(),
  contractsFileOf: (file: string) => `${file}.contracts.json`,
}));

beforeEach(() => {
  vi.mocked(loadContracts).mockReset();
  vi.mocked(saveContracts).mockReset();
  vi.mocked(setAsideContracts).mockReset();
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

/** A session that holds the copy of a failed write over a file that said a key twice. */
function sessionWithWaitingCopy() {
  const onAside = vi.fn();
  const session = sessionOf();
  const project = session.queue.project();
  const context = {
    ...session,
    queue: { change: (write: (current: typeof project) => unknown) => write(project) },
    isCurrent: () => true,
    onAside,
    pendingAside: null,
  } as unknown as SessionContractsContext;

  keepForLater(context, { aside: '/p/copy.bak.json', hasRepeatedKey: true });

  return { context, onAside };
}

describe('the reason of a copy made before a failed write', () => {
  const COPY = { path: '/p/copy.bak.json', hasRepeatedKey: true };

  it('is told by the write that passes', () => {
    const { context, onAside } = sessionWithWaitingCopy();

    tellAside(context, { aside: null });

    expect(onAside).toHaveBeenCalledWith(expect.objectContaining(COPY), 'appeared');
  });

  it.each([
    ['missing', { code: 'missing', path: '/p/x.json', expected: 1 }],
    ['corrupt', { code: 'corrupt', path: '/p/x.json' }],
  ] as const)('is told by "Start over" of a %s file, not as a start over', async (_, block) => {
    const { context, onAside } = sessionWithWaitingCopy();
    const { store } = context;
    const token = store.getState().beginContractsLoad();

    store.getState().settleContractsLoad(token, { kind: 'blocked', block });
    vi.mocked(setAsideContracts).mockResolvedValue({
      ok: true,
      value: { aside: null, doc: emptyContractsFile('sch_1') },
    } as never);

    await startContractsOver(context);

    expect(onAside).toHaveBeenCalledWith(expect.objectContaining(COPY), 'appeared');
  });
});
