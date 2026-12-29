// @vitest-environment node
// SSD-835, S-17 (tester): another program changes the folder right before every single call an operation makes to the
// storage. A schema may be called lost only if its entry AND its file were both away on one side of the change; the
// others never. And whatever a call has caught, the next write tells what the disk holds then.
import { afterEach, describe, expect, it } from 'vitest';
import { KINDS, MANIFEST, V, X, Y, Z, cleanup, dropEntry, idsOnDisk, take, world } from './gone';
import type { Op, Window, World } from './support';

afterEach(cleanup);

interface Kept {
  manifest: string;
  sheet: string;
}
/** The folder with respect to Y; every state is laid from the whole one. */
const STATES: Record<string, (w: World) => Promise<void>> = {
  whole: async () => undefined,
  'without Y': (w) => take(w, Y),
  'without y.json': (w) => w.remove(Y.file),
  'without the entry': (w) => dropEntry(w, Y),
  'with half of project.json': async (w) => {
    const all = await w.get(MANIFEST);

    await w.put(MANIFEST, all.slice(0, Math.floor(all.length / 2)));
  },
  'without project.json': (w) => w.remove(MANIFEST),
};

async function lay(w: World, kept: Kept, state: string): Promise<void> {
  await w.put(MANIFEST, kept.manifest);
  await w.put(Y.file, kept.sheet);
  await STATES[state]!(w);
}

const ACTS: Record<string, (one: Window) => Promise<unknown>> = {
  'saves X': (one) => one.save(X.id, 'edit'),
  'renames Z': (one) => one.rename(Z.id, 'Новая'),
  'deletes V': (one) => one.drop(V.id),
  'creates W': (one) => one.create('w'),
  'writes the contracts of X': (one) => one.contracts(X.id, '/edit'),
  'starts the contracts of X over': (one) => one.startOver(X.id),
  'opens Y': (one) => one.load(Y.id),
  'renames Y': (one) => one.rename(Y.id, 'Новая'),
};
const goneIn = (answer: unknown): string[] => {
  const it = answer as { ok: boolean; gone?: string[]; error?: { gone?: string[] } };

  return [...((it.ok ? it.gone : it.error!.gone) ?? [])];
};

const OPS: Op[] = ['readText', 'readBytes', 'writeText', 'writeBytes', 'exists', 'list', 'remove'];

/** One pass; `n` = 0: the change never comes, the calls are counted. */
async function pass(
  kind: (typeof KINDS)[number],
  act: string,
  from: string,
  to: string,
  n: number,
) {
  const w = await world(kind);
  const kept = { manifest: await w.get(MANIFEST), sheet: await w.get(Y.file) };
  const one = await w.open();

  await lay(w, kept, from);
  let calls = 0;

  for (const op of OPS) {
    const own = one.st[op].bind(one.st) as (...a: unknown[]) => Promise<unknown>;

    (one.st as unknown as Record<string, unknown>)[op] = async (...args: unknown[]) => {
      calls += 1;

      if (calls === n) {
        await lay(w, kept, to);
      }

      return own(...args);
    };
  }

  const answer = await ACTS[act]!(one);

  return { w, one, answer, calls, kept };
}

/** The window never saw both sides whole: it read project.json before the change and looked for the file after it. */
const TORN = [['without the entry', 'without y.json']];
const PAIRS = Object.keys(STATES).flatMap((from) =>
  Object.keys(STATES)
    .filter((to) => to !== from && !TORN.some(([a, b]) => a === from && b === to))
    .map((to) => [from, to] as const),
);

describe.each(KINDS)('%s', (kind) => {
  describe.each(Object.keys(ACTS))('%s', (act) => {
    it.each(kind === 'memory' ? PAIRS : PAIRS.filter(([a, b]) => `${a}${b}`.includes('without Y')))(
      'the folder %s becomes one %s',
      async (from, to) => {
        const total = (await pass(kind, act, from, to, 0)).calls;

        expect(total).toBeGreaterThanOrEqual(1);
        const mayBe = [from, to].includes('without Y');
        let told = 0;

        for (let n = 1; n <= total; n += 1) {
          const { w, one, answer, kept } = await pass(kind, act, from, to, n);
          const gone = goneIn(answer);

          expect(gone, `before call ${n}`).toEqual(gone.includes(Y.id) && mayBe ? [Y.id] : []);
          told += gone.length;

          // the file another program left is not touched by an operation on another schema
          if (act !== 'renames Y' && to !== 'without Y' && to !== 'without y.json') {
            expect(await w.get(Y.file)).toBe(kept.sheet);
          }

          // what the disk holds now is what the next write says
          if (to === 'with half of project.json' && (await w.get(MANIFEST)).at(-2) !== '}') {
            continue;
          }

          const entry = (await w.has(MANIFEST)) && !(await idsOnDisk(w)).includes(Y.id);
          const lost = entry && !(await w.has(Y.file));
          const next = (await one.rename(Z.id, `Снова ${n}`)) as { ok: boolean };

          expect(next.ok).toBe(true);
          expect(goneIn(next), `after the change before call ${n}`).toEqual(lost ? [Y.id] : []);
        }

        // the control: where Y is away from the start, some of the answers do name it
        if (from === 'without Y' && to === 'whole' && act === 'saves X') {
          expect(told).toBeGreaterThan(0);
        }
      },
    );
  });
});
