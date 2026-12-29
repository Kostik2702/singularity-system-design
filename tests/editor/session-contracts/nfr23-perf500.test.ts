// @vitest-environment node
// SSD-476 CT-T4: NFR-23 on PERF500 (500 nodes, 700 edges, index contractCount 5 on every edge, C of 3500
// contracts on disk). Expectations come from requirements NFR-23 and epic-plan CT-14 criterion 1, typed by hand.
import { describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import type { Project } from '../../../src/common/types/storage/project';
import {
  createProject,
  createSchema,
  contractsFileOf,
  saveSchema,
} from '../../../src/storage/projects';
import { MemoryStorage } from '../../../src/storage/adapters/memory/memory-storage';
import { unwrap } from '../../../src/storage/testing/results';
import { ScriptedStorage } from '../../../src/storage/testing/scripted-storage';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import { buildFixture } from '../../fixtures/performance/generate-contracts';
import { settleAll } from './support';

const NOW = () => new Date(2020, 0, 2, 12);
const isContractsFile = (p: string) => p.endsWith('.contracts.json');
const PERF500_PAIR = buildFixture('PERF500-C');
const PERF500 = { schema: PERF500_PAIR.schema, contracts: PERF500_PAIR.contracts! };

async function perf500World() {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(await createProject(storage, '/p', 'Chat', { now: NOW }));
  const alpha = unwrap(await createSchema(storage, project, 'Alpha', { now: NOW }));

  project = alpha.project;
  const beta = unwrap(await createSchema(storage, project, 'Beta', { now: NOW }));

  project = beta.project;
  const alphaId = alpha.schema.id;
  const sheet = { ...(JSON.parse(PERF500.schema) as SchemaFile), id: alphaId, name: 'Alpha' };

  project = unwrap(await saveSchema(storage, project, sheet, { now: NOW }));
  const entry = project.manifest.schemas.find((e) => e.id === alphaId)!;
  const sPath = storage.join(project.dir, entry.file);
  const cPath = storage.join(project.dir, contractsFileOf(entry.file));
  const contracts = PERF500.contracts.replace(
    '"schemaId": "sch_big500"',
    `"schemaId": ${JSON.stringify(alphaId)}`,
  );

  expect(contracts).not.toBe(PERF500.contracts);
  await storage.writeText(cPath, contracts);

  const session = createProjectSession({
    storage,
    initial: project,
    getAutosave: () => true,
    onLeave: vi.fn(),
  });

  session.start();
  await settleAll();
  const mark = storage.log.length;
  const open = () => session.getSnapshot().session!;
  const calls = (op?: string, match?: (path: string) => boolean) =>
    storage.log
      .slice(mark)
      .filter(
        (call) => (op === undefined || call.op === op) && (match === undefined || match(call.path)),
      );

  return { session, open, calls, alphaId, betaId: beta.schema.id, sPath, cPath };
}

type W = Awaited<ReturnType<typeof perf500World>>;
const store = (w: W) => w.open().store.getState();
const move = (w: W, x: number) =>
  store(w).dispatch({ type: 'moveNodes', moves: [{ id: 'n_000', x, y: 5 }] });
const indexSum = (w: W) =>
  store(w).schema.edges.reduce((sum, e) => sum + (e.contractCount ?? 0), 0);

describe('NFR-23 on PERF500', () => {
  it('NFR-23 PERF500: no entry and no export: moves, delete + undo of edges with contracts, saves, switches — 0 calls on *.contracts.json', async () => {
    const w = await perf500World();

    // precondition: the open sheet is PERF500 with its index (700 edges × 5)
    expect(store(w).schema.edges).toHaveLength(700);
    expect(indexSum(w)).toBe(3500);
    move(w, 7);
    await w.open().persistence.save();
    store(w).dispatch({ type: 'removeEdges', ids: ['e_000', 'e_001'] });
    expect(store(w).schema.edges).toHaveLength(698);
    store(w).undo();
    expect(indexSum(w)).toBe(3500);
    move(w, 8);
    await w.open().persistence.save();
    w.session.select(w.betaId);
    await settleAll();
    await settleAll();
    w.session.select(w.alphaId);
    await settleAll();
    await settleAll();
    expect(store(w).schema.edges).toHaveLength(700);
    move(w, 9);
    await w.open().persistence.save();
    const sWrites = w.calls('writeText', (p) => p === w.sPath);

    expect(sWrites.length).toBeGreaterThanOrEqual(3);
    expect(w.calls(undefined, isContractsFile)).toEqual([]);
    // control: the same filter on the same log sees the C file once the user enters
    await w.open().contracts.enter();
    expect(w.calls('readText', (p) => p === w.cPath)).toHaveLength(1);
    expect(w.calls(undefined, isContractsFile).length).toBeGreaterThan(0);
  });

  it('NFR-23 PERF500: a sheet edit with 3500 loaded and clean contracts writes C 0 times', async () => {
    const w = await perf500World();

    await w.open().contracts.enter();
    const phase = store(w).contracts;

    expect(phase.kind).toBe('ready');

    // precondition: the whole C of PERF500 is loaded (700 edges, 3500 contracts), the index still sums to 3500
    if (phase.kind !== 'ready') {
      throw new Error('not ready');
    }

    expect(Object.values(phase.doc.edges).reduce((sum, list) => sum + list.length, 0)).toBe(3500);
    expect(PERF500.contracts.length).toBeGreaterThan(10_000_000);
    expect(indexSum(w)).toBe(3500);
    const before = w.calls('writeText', isContractsFile).length;

    move(w, 11);
    await w.open().persistence.save();
    expect(w.calls('writeText', (p) => p === w.sPath)).toHaveLength(1);
    expect(w.calls('writeText', isContractsFile)).toHaveLength(before);
    expect(before).toBe(0);
    // control: a contracts edit on the same sheet is one write of C, seen by the same filter
    store(w).dispatch({
      type: 'setContractValue',
      edgeId: 'e_000',
      contractId: 'c_000_0',
      path: ['title'],
      value: 'T',
    });
    await w.open().persistence.save();
    expect(w.calls('writeText', (p) => p === w.cPath)).toHaveLength(1);
  });
});
