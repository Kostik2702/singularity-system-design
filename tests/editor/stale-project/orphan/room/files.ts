// What the folder of the room holds, read past the application.
import { CONTRACTS_PATH_X } from '@tests/editor/stale-project/stage';
import type { View } from './window';

async function copyNamesOf({ world }: View) {
  return (await world.names())
    .filter((name) => name.endsWith('.bak.json'))
    .map((name) => `schemas/${name}`);
}

/** The copies as text, byte for byte (latin-1). */
async function copiesOf(view: View) {
  const snap = await view.world.snap();

  return (await copyNamesOf(view)).map((name) => snap[name]!);
}

export function filesOf(view: View) {
  const { world, calls } = view;

  return {
    /** The bars about a copy, each once. */
    bars: () => view.shown.filter((notice) => notice.kind === 'contractsAside'),
    copyNames: () => copyNamesOf(view),
    copies: () => copiesOf(view),
    disk: async (relativePath = CONTRACTS_PATH_X) => (await world.snap())[relativePath],
    /** The titles by edges in the contracts file on the disk; edges with no contract too. */
    titles: async (relativePath = CONTRACTS_PATH_X) => {
      const doc = JSON.parse(await world.get(relativePath)) as {
        edges: Record<string, { title: string }[]>;
      };

      return Object.fromEntries(
        Object.entries(doc.edges).map(([id, list]) => [id, list.map((contract) => contract.title)]),
      );
    },
    /** The calls that touch the contracts file or the copies, from entry `from` of the log. */
    onContractsPath: (from = 0) =>
      calls.log.slice(from).filter((call) => /contracts|^list schemas$/.test(call)),
  };
}

/** Whose contracts are in these bytes: a copy of them is owed. */
function hasContractsOf(bytes: Buffer, id: string) {
  const content = bytes.toString('utf8').replace(/^\uFEFF/, '');

  // Not JSON: nobody can say whose contracts are there, so a copy is owed too
  if (!content.trimEnd().endsWith('}')) {
    return true;
  }

  const { edges } = JSON.parse(content) as { edges: Record<string, unknown[]> };

  return Object.hasOwn(edges, id) && edges[id]!.length > 0;
}

export function lossesOf(view: View) {
  return {
    /** The files with contracts of `id` that the window wrote over, with no copy of the same bytes beside them. */
    lost: async (id = 'e2') => {
      const kept = await copiesOf(view);

      return view.calls.over
        .map((bytes) => Buffer.from(bytes))
        .filter((bytes) => hasContractsOf(bytes, id))
        .map((bytes) => bytes.toString('latin1'))
        .filter((content) => !kept.includes(content));
    },
  };
}
