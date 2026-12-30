import type { World } from '@tests/storage/stale-project/support';

export async function xOfFirstNode(world: World, relativePath: string): Promise<number> {
  return (
    JSON.parse(await world.get(relativePath)) as { layout: { nodes: { n_1: { x: number } } } }
  ).layout.nodes.n_1.x;
}
