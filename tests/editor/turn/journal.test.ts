// SSD-949 (tester), NFR-1: the calls of the storage in runs where every action has ended before the next one; a double
// click on a row is one action. OUT=<file> writes the journal, so that two builds may be compared line by line.
import { appendFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StorageError } from '@/storage/errors';
import { calm, four } from './support';

const RUNS = Number(process.env.RUNS ?? 40);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

function dice(seed: number) {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

it(`${RUNS} runs, one action at a time`, { timeout: 600_000 }, async () => {
  const kinds = new Map<string, number>();

  for (let seed = 1; seed <= RUNS; seed += 1) {
    const random = dice(seed);
    const pick = (count: number) => Math.floor(random() * count);
    const world = await four({ autosave: random() < 0.6 });
    const out: string[] = [];
    /** Ids are made at random: a name in their place, so that two runs may be compared. */
    const ids = new Map<string, string>();
    const plain = (text: string) =>
      [...ids].reduce((all, [id, name]) => all.replaceAll(id, name), text);

    world.disk.before = (op, path, stage) => {
      if (stage === 'call' && op !== 'exists' && random() < 0.05) {
        out.push(`refuse ${op} ${path}`);

        throw new StorageError('io', 'refused', { path });
      }
    };

    for (let step = 0; step < 14 && world.onLeave.mock.calls.length === 0; step += 1) {
      const rows = world.now().project.manifest.schemas.map((entry) => entry.id);
      const id = rows[pick(rows.length)];
      const at = world.disk.log.length;
      const act = pick(11);
      let what: string;

      if (world.now().leaveQuestion !== null) {
        const answer = (['save', 'discard', 'cancel'] as const)[pick(3)]!;

        what = `answer ${answer}`;
        world.session.answerLeave(answer);
      } else if (act < 3 && id) {
        what = 'select';
        world.session.select(id);

        if (random() < 0.4) {
          what = 'double click';
          world.session.select(id);
        }
      } else if (act < 5 && id) {
        what = 'rename';
        void world.session.rename(id, `N${step}`);
      } else if (act === 5 && id) {
        what = id === world.open() ? 'remove the open one' : 'remove another';
        void world.session.remove(id);
      } else if (act === 6) {
        what = 'create';
        void world.session.create(`Z${step}`);
      } else if (act < 9 && world.now().session !== null) {
        what = 'edit';
        world.edit(`M${step}`);
      } else if (act === 9 && world.now().session !== null) {
        what = 'save';
        void world.session.unsavedWork.save();
      } else if (act === 10 && random() < 0.4) {
        what = 'leave';
        world.session.leave();
      } else {
        continue;
      }

      await calm();
      kinds.set(what, (kinds.get(what) ?? 0) + 1);

      for (const entry of world.now().project.manifest.schemas) {
        ids.set(entry.id, `<${step}:${entry.name}>`);
      }

      const now = world.now();

      out.push(
        `${what}: ${world.disk.log
          .slice(at)
          .map((call) => `${call.op} ${call.path}`)
          .join(
            '; ',
          )} => open ${world.nameOf(world.open() ?? '')}, notice ${now.notice?.kind ?? '-'}, question ${now.leaveQuestion !== null}, left ${world.onLeave.mock.calls.length}, busy ${now.isBusy}`,
      );
    }

    if (process.env.OUT) {
      appendFileSync(process.env.OUT, `# ${seed}\n${plain(out.join('\n'))}\n`);
    }

    expect(world.now().isBusy).toBe(false);
    world.session.dispose();
  }

  for (const what of [
    'select',
    'double click',
    'rename',
    'remove another',
    'remove the open one',
    'create',
    'edit',
    'leave',
  ]) {
    expect(kinds.get(what) ?? 0, what).toBeGreaterThan(0);
  }
});
