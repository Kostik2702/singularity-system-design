import type { World } from './support';

export function openState(world: World) {
  return world.open().store.getState();
}
