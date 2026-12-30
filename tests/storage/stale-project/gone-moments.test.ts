// @vitest-environment node
// Another program changes the folder right before every single storage call. A schema may be called lost only if its
// entry and its file were both away on one side of the change.
import { afterEach, describe, expect, it } from 'vitest';
import {
  KINDS,
  MANIFEST,
  SCHEMA_V,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  cleanup,
  idsOnDisk,
  take,
  createWorld,
} from './gone';
import type { Op, Window, World } from './support';
import { dropEntries } from './edits';

afterEach(cleanup);

interface Kept {
  manifest: string;
  sheet: string;
}

/** The folder with respect to Y; every state is laid from the whole one. */
const STATES: Record<string, (world: World) => Promise<void>> = {
  whole: async () => undefined,
  'without Y': (world) => take(world, SCHEMA_Y),
  'without y.json': (world) => world.remove(SCHEMA_Y.file),
  'without the entry': (world) => dropEntries(world, SCHEMA_Y),
  'with half of project.json': async (world) => {
    const all = await world.get(MANIFEST);

    await world.put(MANIFEST, all.slice(0, Math.floor(all.length / 2)));
  },
  'without project.json': (world) => world.remove(MANIFEST),
};

async function lay(world: World, kept: Kept, state: string): Promise<void> {
  await world.put(MANIFEST, kept.manifest);
  await world.put(SCHEMA_Y.file, kept.sheet);
  await STATES[state]!(world);
}

const ACTS: Record<string, (one: Window) => Promise<unknown>> = {
  'saves X': (one) => one.save(SCHEMA_X.id, 'edit'),
  'renames Z': (one) => one.rename(SCHEMA_Z.id, 'Новая'),
  'deletes V': (one) => one.drop(SCHEMA_V.id),
  'creates W': (one) => one.create('w'),
  'writes the contracts of X': (one) => one.contracts(SCHEMA_X.id, '/edit'),
  'starts the contracts of X over': (one) => one.startOver(SCHEMA_X.id),
  'opens Y': (one) => one.load(SCHEMA_Y.id),
  'renames Y': (one) => one.rename(SCHEMA_Y.id, 'Новая'),
};

function goneIn(answer: unknown): string[] {
  const it = answer as { ok: boolean; gone?: string[]; error?: { gone?: string[] } };

  return [...((it.ok ? it.gone : it.error!.gone) ?? [])];
}

const OPS: Op[] = ['readText', 'readBytes', 'writeText', 'writeBytes', 'exists', 'list', 'remove'];

interface Change {
  from: string;
  to: string;
  count: number;
}

/** One pass; `count` = 0: the change never comes, the calls are counted. */
async function pass(kind: (typeof KINDS)[number], act: string, { from, to, count }: Change) {
  const world = await createWorld(kind);
  const kept = { manifest: await world.get(MANIFEST), sheet: await world.get(SCHEMA_Y.file) };
  const one = await world.open();

  await lay(world, kept, from);
  let calls = 0;

  for (const op of OPS) {
    const own = one.storage[op].bind(one.storage) as (...args: unknown[]) => Promise<unknown>;

    (one.storage as unknown as Record<string, unknown>)[op] = async (...args: unknown[]) => {
      calls += 1;

      if (calls === count) {
        await lay(world, kept, to);
      }

      return own(...args);
    };
  }

  const answer = await ACTS[act]!(one);

  return { world, one, answer, calls, kept };
}

/** The window never saw both sides whole: it read project.json before the change and looked for the file after it. */
const TORN = [['without the entry', 'without y.json']];
const PAIRS = Object.keys(STATES).flatMap((from) =>
  Object.keys(STATES)
    .filter((to) => to !== from && !TORN.some(([first, second]) => first === from && second === to))
    .map((to) => [from, to] as const),
);

/** Only Y may be named, and only where it can be gone. */
function namedOf(gone: string[], canName: boolean): string[] {
  return gone.includes(SCHEMA_Y.id) && canName ? [SCHEMA_Y.id] : [];
}

function isSheetKept(act: string, to: string): boolean {
  return act !== 'renames Y' && to !== 'without Y' && to !== 'without y.json';
}

/** The other program left project.json cut in the middle. */
async function isHalfWritten(world: World, to: string): Promise<boolean> {
  if (to !== 'with half of project.json') {
    return false;
  }

  const manifest = await world.get(MANIFEST);

  return manifest.at(-2) !== '}';
}

/** `project.json` lists no Y and there is no file of Y. */
async function isLostY(world: World): Promise<boolean> {
  const hasManifest = await world.has(MANIFEST);

  if (!hasManifest) {
    return false;
  }

  const ids = await idsOnDisk(world);
  const hasSheet = await world.has(SCHEMA_Y.file);

  return !ids.includes(SCHEMA_Y.id) && !hasSheet;
}

describe.each(KINDS)('%s', (kind) => {
  describe.each(Object.keys(ACTS))('%s', (act) => {
    it.each(
      kind === 'memory'
        ? PAIRS
        : PAIRS.filter(([first, second]) => `${first}${second}`.includes('without Y')),
    )('the folder %s becomes one %s', async (from, to) => {
      const total = (await pass(kind, act, { from, to, count: 0 })).calls;

      expect(total).toBeGreaterThanOrEqual(1);
      const canName = [from, to].includes('without Y');
      let told = 0;

      for (let index = 1; index <= total; index += 1) {
        const { world, one, answer, kept } = await pass(kind, act, { from, to, count: index });
        const gone = goneIn(answer);

        expect(gone, `before call ${index}`).toEqual(namedOf(gone, canName));
        told += gone.length;

        // The file another program left is not touched by an operation on another schema
        if (isSheetKept(act, to)) {
          expect(await world.get(SCHEMA_Y.file)).toBe(kept.sheet);
        }

        // What the disk holds now is what the next write says
        const isCut = await isHalfWritten(world, to);

        if (isCut) {
          continue;
        }

        const isLost = await isLostY(world);
        const next = (await one.rename(SCHEMA_Z.id, `Снова ${index}`)) as { ok: boolean };

        expect(next.ok).toBe(true);
        expect(goneIn(next), `after the change before call ${index}`).toEqual(
          isLost ? [SCHEMA_Y.id] : [],
        );
      }

      // The control: where Y is away from the start, some of the answers do name it
      if (from === 'without Y' && to === 'whole' && act === 'saves X') {
        expect(told).toBeGreaterThan(0);
      }
    });
  });
});
