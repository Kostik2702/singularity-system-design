// SSD-790 (tester): the project of the scenarios, «Магазин» with «Заказы» (a), «Оплата» (b) and «Склад» (d), each with
// contracts, and what gets put in place of `schemas/a.json` past the application.
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsOf, makeWorld, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Seed, World } from '@tests/storage/stale-project/support';

export const SCHEMA_A: Seed = { id: 'sch_a', name: 'Заказы', file: 'schemas/a.json' };
export const SCHEMA_B: Seed = { id: 'sch_b', name: 'Оплата', file: 'schemas/b.json' };
export const SCHEMA_D: Seed = { id: 'sch_d', name: 'Склад', file: 'schemas/d.json' };

export async function shop(
  seeds: readonly Seed[] = [SCHEMA_A, SCHEMA_B, SCHEMA_D],
  on?: { inner: StorageAdapter; root: string },
): Promise<World> {
  let at = on;

  if (at === undefined) {
    const inner = new MemoryStorage();

    await inner.mkdir('/work');
    at = { inner, root: '/work' };
  }

  const world = await makeWorld(at.inner, at.root, seeds);

  await world.put('project.json', toJsonText({ ...(await world.raw()), name: 'Магазин' }));

  return world;
}

/** A link to a node that is not there: whole JSON with its own id and name, and it does not parse as a schema. */
export function broken(id: string, name: string): string {
  const schema = schemaOf(id, name) as unknown as { edges: { to: { node: string } }[] };

  schema.edges[0]!.to.node = 'n_nowhere';

  return toJsonText(schema);
}

export function reserved(id: string, name: string): string {
  const schema = schemaOf(id, name) as unknown as { nodes: { id: string }[] };

  return toJsonText({
    ...schema,
    nodes: [...schema.nodes, { id: 'constructor', type: 'service', name: 'x' }],
    layout: {
      nodes: { n_1: { x: 0, y: 0 }, n_2: { x: 300, y: 0 }, constructor: { x: 600, y: 0 } },
      edges: { e_1: { waypoints: [] } },
    },
  });
}

export function whole(id: string, name: string, more: object = {}): string {
  return toJsonText({ ...schemaOf(id, name), ...more });
}

export function contracts(schemaId: string): string {
  return toJsonText(contractsOf(schemaId));
}
