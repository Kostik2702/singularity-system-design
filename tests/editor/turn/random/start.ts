// The slow or refusing disk of a run and the start of its session.
import { StorageError } from '@/storage/errors';
import { seededRandom } from '@/model/fixtures-random';
import { four } from '@tests/editor/turn/support';
import type { Four } from '@tests/editor/turn/support';
import { noteChange, noteLeft } from './notices';
import type { Met, Sim } from './sim';

function refuse(path: string): never {
  throw new StorageError('io', 'refused', { path });
}

/** The refusals the disk makes while the run is on. */
function refuseAtRandom(sim: Sim, op: string, path: string) {
  if (op === 'writeText' && path.endsWith('project.json') && sim.random() < 0.1) {
    sim.trace.push('refuse project.json');
    refuse(path);
  }

  if (op === 'readText' && /schemas\/[^/.]+\.json$/.test(path) && sim.random() < 0.06) {
    sim.trace.push(`refuse the read of ${path}`);
    sim.reading = path;
    refuse(path);
  }
}

/** The disk under the run. It is handed over as it is: one more `await` around it would change every run. */
async function slowDisk(sim: Sim, stage: string, { op, path }: { op: string; path: string }) {
  if (stage !== 'call') {
    return;
  }

  if (sim.isChaos && sim.random() < 0.5) {
    await new Promise<void>((go) => sim.parked.push(go));
  }

  if (op === 'writeText' && sim.isXRefused && path.endsWith('/x.json')) {
    sim.met.xRefused += 1;
    refuse(path);
  }

  if (sim.isChaos) {
    refuseAtRandom(sim, op, path);
  }
}

function listedBy(world: Four, key: 'name' | 'file') {
  return new Map(
    world
      .now()
      .project.manifest.schemas.map((listedEntry) => [listedEntry.id, listedEntry[key]] as const),
  );
}

export async function startSim(seed: number, met: Met): Promise<Sim> {
  const random = seededRandom(seed);
  const autosave = random() < 0.6;

  if (!autosave) {
    met.autosaveOff += 1;
  }

  const world = await four({ autosave });
  const isXRefused = autosave && random() < 0.35;

  return {
    seed,
    met,
    world,
    random,
    trace: [`autosave ${autosave}, X refused ${isXRefused}`],
    isXRefused,
    parked: [],
    isChaos: true,
    reading: null,
    problems: [],
    model: listedBy(world, 'name'),
    fileOf: listedBy(world, 'file'),
    waiting: [],
    goingAway: new Set(),
    takes: new Map(),
    refused: 0,
    way: null,
    created: null,
    running: null,
    hasLeft: false,
    startedTo: null,
    closings: 0,
    owed: [],
    isCalledOff: false,
    isGiven: false,
    count: 0,
  };
}

export function watch(sim: Sim) {
  const { world } = sim;

  world.disk.before = (op, path, stage) => slowDisk(sim, stage, { op, path });
  let before = world.now();

  world.session.subscribe(() => {
    const now = world.now();
    const last = before;

    before = now;
    noteChange(sim, now, last);
  });

  world.onLeave.mockImplementation(() => noteLeft(sim));
}
