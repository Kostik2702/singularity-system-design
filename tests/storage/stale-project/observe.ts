import type { World, Window } from './support';

export function callsOfWindow(world: World, one: Window) {
  return one.storage.log.map((call) => `${call.op} ${call.path.slice(world.dir.length + 1)}`);
}

export async function backupCopies(world: World) {
  return (await world.names()).filter((name) => name.endsWith('.bak.json'));
}
