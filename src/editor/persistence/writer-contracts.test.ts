import { describe, expect, it, vi } from 'vitest';
import { readyStore } from '@/editor/core/test-support';
import { createWriter } from './writer';

interface Refusal {
  isSchemaLost?: true;
  hasWrittenContracts?: true;
}

interface Step {
  ok?: object;
  fail?: Refusal;
  during?: () => void;
}

class RefusedWrite extends Error {
  readonly isSchemaLost: boolean;
  readonly hasWrittenContracts: boolean;

  constructor(call: string, { isSchemaLost, hasWrittenContracts }: Refusal) {
    super(call);
    this.isSchemaLost = isSchemaLost === true;
    this.hasWrittenContracts = hasWrittenContracts === true;
  }
}

function setup(schema: Step[] = [], contracts: Step[] = []) {
  const { store } = readyStore();
  const log: string[] = [];

  function answer(call: string, steps: Step[]) {
    log.push(call);
    const step = steps.shift() ?? {};

    step.during?.();

    if (step.fail) {
      throw new RefusedWrite(call, step.fail);
    }

    return step.ok;
  }

  const writer = createWriter({
    store,
    saveSchema: vi.fn(async (_schema, isOnlyMissing?: true) =>
      answer(isOnlyMissing ? 'schema onlyMissing' : 'schema', schema),
    ),
    saveContracts: vi.fn(async (_doc, isUntouched?: true, shouldKeep?: true) => {
      if (shouldKeep) {
        return answer('contracts keep', contracts);
      }

      return answer(isUntouched ? 'contracts untouched' : 'contracts', contracts);
    }),
  });

  async function cycle(options?: { isContractsOnly: true }) {
    log.length = 0;
    writer.start(() => {}, options);
    await writer.inFlight;

    return log;
  }

  return { store, writer, log, cycle };
}

type Session = ReturnType<typeof setup>;

function editContracts({ store }: Session) {
  store.getState().dispatch({
    type: 'setContractValue',
    edgeId: 'web',
    contractId: 'h1',
    path: ['title'],
    value: 'Edited',
  });
}

function reverseEdge({ store }: Session) {
  store.getState().dispatch({ type: 'reverseEdge', id: 'in' });
}

function replaceSheet({ store }: Session) {
  const { schema, replaceSchema } = store.getState();

  replaceSchema(schema);
}

function loadContractsAgain({ store }: Session) {
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, { kind: 'absent', path: '/p/contracts.json' });
}

const LOST: Step = { fail: { isSchemaLost: true } };

describe('a repeat of contracts nobody edited', () => {
  it('stays a repeat that keeps the sheet after only the record of the file failed', async () => {
    const session = setup(
      [{ ok: { isSheetKept: true } }],
      [{ fail: { hasWrittenContracts: true } }],
    );

    session.writer.demand();
    await session.cycle();

    const log = await session.cycle();

    expect(log).toEqual(['contracts keep']);
  });
});

describe('contracts unloaded while their write runs', () => {
  async function writeAndUnload() {
    const steps: Step[] = [];
    const session = setup([], steps);

    steps.push({ during: () => replaceSheet(session) });
    editContracts(session);

    await session.cycle();

    return session;
  }

  it('does not leave the disk stale', async () => {
    const { writer } = await writeAndUnload();

    expect(writer.isDiskStale).toBe(false);
  });

  it('asks for no extra write once they are loaded again', async () => {
    const session = await writeAndUnload();

    loadContractsAgain(session);

    expect(session.writer.hasUnsavedChanges).toBe(false);
  });
});

describe('the cycle of the contracts alone', () => {
  it('reads as under way for a subscriber woken by its first mark', async () => {
    const { store, writer } = setup();
    const seen: boolean[] = [];

    store.subscribe(() => seen.push(writer.inFlight !== null));

    writer.start(() => {}, { isContractsOnly: true });
    await writer.inFlight;

    expect(seen[0]).toBe(true);
  });
});

describe('a reversal whose sheet record comes back with the schema write', () => {
  it('writes the contracts once more beside it in the same cycle', async () => {
    const session = setup([{ ok: { hasSchemaReturned: true } }]);

    reverseEdge(session);

    const log = await session.cycle();

    expect(log).toEqual(['contracts', 'schema', 'contracts untouched']);
    expect(session.writer.hasUnsavedChanges).toBe(false);
  });
});

describe('contracts refused for a lost schema that has been replaced meanwhile', () => {
  it('runs no pass of the schema, since nothing is unsaved', async () => {
    const steps: Step[] = [];
    const session = setup([], steps);

    steps.push({ ...LOST, during: () => replaceSheet(session) });
    editContracts(session);

    const log = await session.cycle();

    expect(log).toEqual(['contracts']);
  });
});

describe('forgetting the disk state of the sheet', () => {
  it('drops what was owed: the next write of a clean sheet is an ordinary one', async () => {
    const session = setup([{ fail: {} }], [LOST]);

    editContracts(session);
    await session.cycle();
    replaceSheet(session);
    session.writer.forgetStale('schema');
    session.writer.forgetStale('contracts');

    const log = await session.cycle();

    expect(log).toEqual(['schema']);
  });
});
