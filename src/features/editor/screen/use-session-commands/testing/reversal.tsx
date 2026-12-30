import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorNotice } from '@/common/types/features/editor/screen/screen-notices';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { EditorProvider } from '@/editor';
import { blankSchema } from '@/model/fixtures';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { makeOldDate } from '@/storage/testing/clock';
import { nextTask } from '@/storage/testing/tasks';
import { isContractsPath } from '@/storage/testing/paths';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { useSessionCommands } from '@/features/editor/screen/use-session-commands';

type Edges = Record<string, ContractsFile['edges'][string]>;

/**
 * `e1` `a` -> `b` with a contract, `e2` `a` -> `b` with no contracts, `e3` a loop on `a`, `e4` `b` -> `a` of the same
 * type as `e1`.
 */
export const EDGES: SchemaEdge[] = [
  { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 1 },
  { id: 'e2', type: 'async', from: { node: 'a' }, to: { node: 'b' } },
  { id: 'e3', type: 'generic', from: { node: 'a' }, to: { node: 'a' } },
];

export function e1Contracts(): Edges {
  return {
    e1: [
      { id: 'c1', form: 'http', method: 'GET', path: '/x', responsibility: { from: 'A' } },
    ] as Edges[string],
  };
}

export async function createWorld(
  options: {
    contracts?: string | null | ((schemaId: string) => string | null);
    edges?: SchemaEdge[];
  } = {},
) {
  const storage = new ScriptedStorage(new MemoryStorage());
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate }),
  );
  const first = unwrap(
    await createSchema({ adapter: storage, project }, 'Alpha', { now: makeOldDate }),
  );

  project = first.project;
  const schemaId = first.schema.id;
  const edges = options.edges ?? EDGES;
  const schema = blankSchema({
    id: schemaId,
    name: 'Alpha',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges,
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
      edges: Object.fromEntries(edges.map((edge) => [edge.id, { waypoints: [] }])),
    },
  });

  project = unwrap(await saveSchema({ adapter: storage, project }, schema, { now: makeOldDate }));
  const contractsPath = storage.join(
    project.dir,
    contractsFileOf(project.manifest.schemas[0]!.file),
  );
  const file = (contractsEdges: Edges): string =>
    serializeContracts({ formatVersion: 1, schemaId, edges: contractsEdges } as ContractsFile);

  const givenText = () => {
    if (typeof options.contracts === 'function') {
      return options.contracts(schemaId);
    }

    if (options.contracts === undefined) {
      return file(e1Contracts());
    }

    return options.contracts;
  };

  const given = givenText();

  if (given !== null) {
    await storage.writeText(contractsPath, given);
  }

  return { storage, project, schemaId, contractsPath, file };
}

/** The real session of the project over the world: its store, its contracts part, its reads. */
export async function openSession(world: Awaited<ReturnType<typeof createWorld>>) {
  const session = createProjectSession({
    storage: world.storage,
    initial: world.project,
    isAutosaveOn: () => false,
    onLeave: vi.fn(),
  });

  session.start();
  await nextTask();
  const open = () => session.getSnapshot().session!;
  const mark = world.storage.log.length;

  return {
    open,
    reads: () =>
      world.storage.log
        .slice(mark)
        .filter((call) => call.op === 'readText' && isContractsPath(call.path)).length,
  };
}

export function mountHook(
  session: ReturnType<ReturnType<typeof createProjectSession>['getSnapshot']>['session'],
) {
  const report = vi.fn<(notice: EditorNotice | null) => void>();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EditorProvider store={session!.store}>{children}</EditorProvider>
  );
  const hook = renderHook(
    () =>
      useSessionCommands({
        session: session!,
        isBusy: false,
        report,
        canvas: { screenToSheet: (point) => point },
        sheetRef: { current: null },
        measureCorner: () => (corner) => ({ x: corner.x, y: corner.y }),
      }),
    { wrapper },
  );

  return { report, hook };
}

export function edgeOf(store: EditorStore, id: string) {
  return store.getState().schema.edges.find((edge) => edge.id === id)!;
}

export function ends(store: EditorStore, id: string) {
  return `${edgeOf(store, id).from.node}>${edgeOf(store, id).to.node}`;
}
