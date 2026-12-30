// @vitest-environment node
// SSD-835, S-17 (tester): another program changes the folder right before every single call an operation makes to the
// storage. A schema may be called lost only if its entry AND its file were both away on one side of the change; the
// others never. And whatever a call has caught, the next write tells what the disk holds then.
import { afterEach, describe, expect, it } from 'vitest';
import {
  KINDS,
  MANIFEST,
  SCHEMA_V,
  SCHEMA_X,
  SCHEMA_Y,
  SCHEMA_Z,
  cleanup,
  dropEntry,
  idsOnDisk,
  take,
  createWorld,
} from './gone';
import type { Op, Window, World } from './support';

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
  'without the entry': (world) => dropEntry(world, SCHEMA_Y),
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

/** One pass; `count` = 0: the change never comes, the calls are counted. */
async function pass(
  kind: (typeof KINDS)[number],
  act: string,
  from: string,
  to: string,
  count: number,
) {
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

describe.each(KINDS)('%s', (kind) => {
  describe.each(Object.keys(ACTS))('%s', (act) => {
    it.each(
      kind === 'memory'
        ? PAIRS
        : PAIRS.filter(([first, second]) => `${first}${second}`.includes('without Y')),
    )('the folder %s becomes one %s', async (from, to) => {
      const total = (await pass(kind, act, from, to, 0)).calls;

      expect(total).toBeGreaterThanOrEqual(1);
      const mayBe = [from, to].includes('without Y');
      let told = 0;

      for (let index = 1; index <= total; index += 1) {
        const { world, one, answer, kept } = await pass(kind, act, from, to, index);
        const gone = goneIn(answer);

        expect(gone, `before call ${index}`).toEqual(
          gone.includes(SCHEMA_Y.id) && mayBe ? [SCHEMA_Y.id] : [],
        );
        told += gone.length;

        // the file another program left is not touched by an operation on another schema
        if (act !== 'renames Y' && to !== 'without Y' && to !== 'without y.json') {
          expect(await world.get(SCHEMA_Y.file)).toBe(kept.sheet);
        }

        // what the disk holds now is what the next write says
        if (to === 'with half of project.json' && (await world.get(MANIFEST)).at(-2) !== '}') {
          continue;
        }

        const entry =
          (await world.has(MANIFEST)) && !(await idsOnDisk(world)).includes(SCHEMA_Y.id);
        const lost = entry && !(await world.has(SCHEMA_Y.file));
        const next = (await one.rename(SCHEMA_Z.id, `Снова ${index}`)) as { ok: boolean };

        expect(next.ok).toBe(true);
        expect(goneIn(next), `after the change before call ${index}`).toEqual(
          lost ? [SCHEMA_Y.id] : [],
        );
      }

      // the control: where Y is away from the start, some of the answers do name it
      if (from === 'without Y' && to === 'whole' && act === 'saves X') {
        expect(told).toBeGreaterThan(0);
      }
    });
  });
});
