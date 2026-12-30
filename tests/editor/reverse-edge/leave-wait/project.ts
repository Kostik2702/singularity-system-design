// The project of the stand on a scripted storage: three schemas, and the contracts file of Alpha.
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { blankSchema } from '@/model/fixtures';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { makeOldDate } from '@/storage/testing/clock';
import { unwrap } from '@/storage/testing/results';
import type { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { E1, TWIN, contractsText } from './data';
import type { Options } from './data';

export type Ids = Record<'alpha' | 'beta' | 'gamma', string>;

function edgesOf(name: string, options: Options) {
  if (name !== 'Alpha') {
    return [{ ...E1, contractCount: undefined }];
  }

  if (options.hasTwin) {
    return [E1, TWIN];
  }

  return [E1];
}

function schemaNamed(id: string, name: string, edges: SchemaEdge[]) {
  return blankSchema({
    id,
    name,
    nodes: [
      { id: 'a', type: 'service', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: edges.map((edge) => JSON.parse(JSON.stringify(edge)) as SchemaEdge),
    layout: {
      nodes: { a: { x: 0, y: 0 }, b: { x: 240, y: 0 } },
      edges: Object.fromEntries(edges.map((edge) => [edge.id, { waypoints: [] }])),
    },
  });
}

export async function createChat(storage: ScriptedStorage, options: Options) {
  let project: Project = unwrap(
    await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate }),
  );
  const ids: Ids = { alpha: '', beta: '', gamma: '' };

  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    const made = unwrap(
      await createSchema({ adapter: storage, project }, name, { now: makeOldDate }),
    );

    ids[name.toLowerCase() as keyof typeof ids] = made.schema.id;

    const schema = schemaNamed(made.schema.id, name, edgesOf(name, options));

    project = unwrap(
      await saveSchema({ adapter: storage, project: made.project }, schema, { now: makeOldDate }),
    );
  }

  return { project, ids };
}

export function pathsOf(storage: ScriptedStorage, project: Project, ids: Ids) {
  const at = (file: string) => storage.join(project.dir, file);
  const fileOf = (id: string) =>
    at(project.manifest.schemas.find((entry) => entry.id === id)!.file);

  return {
    schema: fileOf(ids.alpha),
    contracts: contractsFileOf(fileOf(ids.alpha)),
    beta: fileOf(ids.beta),
    gamma: fileOf(ids.gamma),
    manifest: at('project.json'),
  };
}

export type Paths = ReturnType<typeof pathsOf>;

/** What lies at the path of the contracts of Alpha before the session starts; null: nothing. */
export function contractsBefore(options: Options, ids: Ids) {
  if (typeof options.contracts === 'function') {
    return options.contracts(ids);
  }

  if (options.contracts === undefined) {
    return contractsText(ids.alpha);
  }

  return options.contracts;
}
