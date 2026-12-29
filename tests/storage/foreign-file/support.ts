// SSD-790 (tester): the project of the scenarios, «Магазин» with «Заказы» (a), «Оплата» (b) and «Склад» (d), each with
// contracts, and what gets put in place of `schemas/a.json` past the application.
import type { StorageAdapter } from '@/common/types/storage/adapter';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { contractsOf, makeWorld, schemaOf, text } from '@tests/storage/stale-project/support';
import type { Seed, World } from '@tests/storage/stale-project/support';

export const A: Seed = { id: 'sch_a', name: 'Заказы', file: 'schemas/a.json' };
export const B: Seed = { id: 'sch_b', name: 'Оплата', file: 'schemas/b.json' };
export const D: Seed = { id: 'sch_d', name: 'Склад', file: 'schemas/d.json' };

export async function shop(
  seeds: readonly Seed[] = [A, B, D],
  on?: { inner: StorageAdapter; root: string },
): Promise<World> {
  let at = on;

  if (at === undefined) {
    const inner = new MemoryStorage();

    await inner.mkdir('/work');
    at = { inner, root: '/work' };
  }

  const w = await makeWorld(at.inner, at.root, seeds);

  await w.put('project.json', text({ ...(await w.raw()), name: 'Магазин' }));

  return w;
}

/** A link to a node that is not there: whole JSON with its own id and name, and it does not parse as a schema. */
export const broken = (id: string, name: string): string => {
  const schema = schemaOf(id, name) as unknown as { edges: { to: { node: string } }[] };

  schema.edges[0]!.to.node = 'n_nowhere';

  return text(schema);
};

export const reserved = (id: string, name: string): string => {
  const schema = schemaOf(id, name) as unknown as { nodes: { id: string }[] };

  return text({
    ...schema,
    nodes: [...schema.nodes, { id: 'constructor', type: 'service', name: 'x' }],
    layout: {
      nodes: { n_1: { x: 0, y: 0 }, n_2: { x: 300, y: 0 }, constructor: { x: 600, y: 0 } },
      edges: { e_1: { waypoints: [] } },
    },
  });
};

export const whole = (id: string, name: string, more: object = {}): string =>
  text({ ...schemaOf(id, name), ...more });
export const contracts = (schemaId: string): string => text(contractsOf(schemaId));
