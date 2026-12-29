// SSD-949 (tester), NFR-1: the calls of the storage in runs where every action has ended before the next one; a double
// click on a row is one action. OUT=<file> writes the journal, so that two builds may be compared line by line.
import { appendFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { calm, four } from './support';
import { StorageError } from '../../../src/storage/errors';

const RUNS = Number(process.env.RUNS ?? 40);

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

function dice(seed: number) {
  let a = seed;

  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);

    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

it(`${RUNS} runs, one action at a time`, { timeout: 600_000 }, async () => {
  const kinds = new Map<string, number>();

  for (let seed = 1; seed <= RUNS; seed += 1) {
    const rand = dice(seed);
    const pick = (n: number) => Math.floor(rand() * n);
    const w = await four({ autosave: rand() < 0.6 });
    const out: string[] = [];
    /** Ids are made at random: a name in their place, so that two runs may be compared. */
    const ids = new Map<string, string>();
    const plain = (text: string) =>
      [...ids].reduce((all, [id, name]) => all.replaceAll(id, name), text);

    w.disk.before = (op, path, stage) => {
      if (stage === 'call' && op !== 'exists' && rand() < 0.05) {
        out.push(`refuse ${op} ${path}`);

        throw new StorageError('io', 'refused', { path });
      }
    };

    for (let step = 0; step < 14 && w.onLeave.mock.calls.length === 0; step += 1) {
      const rows = w.now().project.manifest.schemas.map((e) => e.id);
      const id = rows[pick(rows.length)];
      const at = w.disk.log.length;
      const act = pick(11);
      let what: string;

      if (w.now().leaveQuestion !== null) {
        const answer = (['save', 'discard', 'cancel'] as const)[pick(3)]!;

        what = `answer ${answer}`;
        w.session.answerLeave(answer);
      } else if (act < 3 && id) {
        what = 'select';
        w.session.select(id);

        if (rand() < 0.4) {
          what = 'double click';
          w.session.select(id);
        }
      } else if (act < 5 && id) {
        what = 'rename';
        void w.session.rename(id, `N${step}`);
      } else if (act === 5 && id) {
        what = id === w.open() ? 'remove the open one' : 'remove another';
        void w.session.remove(id);
      } else if (act === 6) {
        what = 'create';
        void w.session.create(`Z${step}`);
      } else if (act < 9 && w.now().session !== null) {
        what = 'edit';
        w.edit(`M${step}`);
      } else if (act === 9 && w.now().session !== null) {
        what = 'save';
        void w.session.unsavedWork.save();
      } else if (act === 10 && rand() < 0.4) {
        what = 'leave';
        w.session.leave();
      } else {
        continue;
      }

      await calm();
      kinds.set(what, (kinds.get(what) ?? 0) + 1);

      for (const e of w.now().project.manifest.schemas) {
        ids.set(e.id, `<${step}:${e.name}>`);
      }

      const now = w.now();

      out.push(
        `${what}: ${w.disk.log
          .slice(at)
          .map((c) => `${c.op} ${c.path}`)
          .join(
            '; ',
          )} => open ${w.nameOf(w.open() ?? '')}, notice ${now.notice?.kind ?? '-'}, question ${now.leaveQuestion !== null}, left ${w.onLeave.mock.calls.length}, busy ${now.busy}`,
      );
    }

    if (process.env.OUT) {
      appendFileSync(process.env.OUT, `# ${seed}\n${plain(out.join('\n'))}\n`);
    }

    expect(w.now().busy).toBe(false);
    w.session.dispose();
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
