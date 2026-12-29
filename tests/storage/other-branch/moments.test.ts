// @vitest-environment node
// SSD-804 (tester): another program puts the contracts of F at the place right before every single call an operation
// makes to the storage. Afterwards those bytes lie at the place or in a copy. The moments where they are lost are typed
// by hand and nothing else may appear among them: the operation has read the place already (Р-20 for a write, Р-18 for a
// deletion), or it does not read it at all, the contracts being its own (G-5).
import { afterEach, describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/contracts';
import { contractsOf, ok, schemaOf, text } from '@tests/storage/stale-project/support';
import type { Op, Window, World } from '@tests/storage/stale-project/support';
import {
  F,
  FILE_F,
  KINDS,
  M,
  O,
  PLACE,
  SHEET,
  cleanup,
  latin,
  putBytes,
  read,
  shop,
  theirs,
} from './support';

afterEach(cleanup);
const COPY = 'schemas/billing.contracts.20261225T100000Z.bak.json';
const AFTER = theirs('sch_g', 'came-meanwhile');

interface Case {
  /** What lies at the place when the window reads it. */
  there: string | Uint8Array | null;
  prepare?: (w: World, one: Window) => Promise<void>;
  act: (one: Window, base: ContractsBase) => Promise<{ ok: boolean }>;
  /** The calls before which the change is lost. */
  lost: string[];
  place?: string;
}
const COPYING = ['list schemas', `writeBytes ${COPY}`, `writeText ${PLACE}`];
const write = (one: Window, base: ContractsBase) => one.contracts(M.id, '/m', base);
const NEXT = 'schemas/billing-2.contracts.json';
const CASES: Record<string, Case> = {
  'a write, F lay there': { there: FILE_F, act: write, lost: COPYING },
  'a write, nothing lay there': { there: null, act: write, lost: [`writeText ${PLACE}`] },
  'a write, the third schema lay there': { there: theirs('sch_t'), act: write, lost: COPYING },
  'a write after a refusal (base unsure)': {
    there: theirs(M.id),
    act: (one) => write(one, { kind: 'unsure' } as ContractsBase),
    lost: [`writeText ${PLACE}`],
  },
  'a write over the own contracts': {
    there: theirs(M.id),
    act: (one) => write(one, one.ours(M.id)),
    // G-5: the place is not read
    lost: ['readText project.json', `readBytes ${SHEET}`, `writeText ${PLACE}`],
  },
  'start over': { there: FILE_F, act: (one) => one.startOver(M.id), lost: COPYING },
  'a deletion, its contracts lay there': {
    there: theirs(M.id),
    act: (one) => one.drop(M.id),
    lost: [`remove ${SHEET}`, `remove ${PLACE}`],
  },
  'a deletion, F lay there': { there: FILE_F, act: (one) => one.drop(M.id), lost: [] },
};

/** One pass; `n` = 0: nothing is changed, the calls are counted. */
async function pass(kind: (typeof KINDS)[number], one: Case, n: number) {
  const place = one.place ?? PLACE;
  const w = await shop(kind, [M, O]);

  if (one.there !== null) {
    await putBytes(w, place, one.there);
  }

  const window = await w.open();
  const base = (await read(window, M.id)) as ContractsBase;

  await one.prepare?.(w, window);
  window.st.log = [];
  const calls: string[] = [];
  const ops: Op[] = [
    'readText',
    'readBytes',
    'writeText',
    'writeBytes',
    'exists',
    'list',
    'remove',
  ];

  for (const op of ops) {
    const own = window.st[op].bind(window.st) as (...a: unknown[]) => Promise<unknown>;

    (window.st as unknown as Record<string, unknown>)[op] = async (...args: unknown[]) => {
      calls.push(`${op} ${String(args[0]).slice(w.dir.length + 1)}`);

      if (calls.length === n) {
        await putBytes(w, place, AFTER);
      }

      return own(...args);
    };
  }

  await one.act(window, base);

  return { w, calls };
}

describe.each(KINDS)('%s', (kind) => {
  it.each(Object.keys(CASES))('%s', async (label) => {
    const one = CASES[label]!;
    const total = (await pass(kind, one, 0)).calls.length;

    expect(total).toBeGreaterThanOrEqual(4);
    const lost: string[] = [];

    for (let n = 1; n <= total; n += 1) {
      const { w, calls } = await pass(kind, one, n);
      const files = Object.entries(await w.snap());
      const kept = files.some(
        ([rel, bytes]) => /\.contracts\./.test(rel) && bytes === latin(AFTER),
      );

      if (!kept) {
        lost.push(calls[n - 1]!);
      }
      // what lay there before the change is what another program wrote over; the application never lost F on its own
    }

    expect([...new Set(lost)]).toEqual(one.lost);
  });
});

it('S-20 the schema moves to another name: the contracts of another branch there go to a copy', async () => {
  // the entry and the files of F are gone, M has the name; billing-2.json is of F already, contracts of G beside it
  const w = await shop('memory', [F, O]);

  await putBytes(w, PLACE, FILE_F);
  const one = await w.open();

  expect((await read(one, F.id)).kind).toBe('ours');
  await w.put(SHEET, text(schemaOf(M.id, 'Billing')));
  await w.put('schemas/billing-2.json', text(schemaOf(F.id, 'Billing')));
  await putBytes(w, NEXT, AFTER);
  await w.edit((all) => all.map((e) => (e.id === F.id ? { ...e, id: M.id } : e)));
  ok(await one.save(F.id, 'edit'));
  const base = { kind: 'ours', file: PLACE } as ContractsBase;
  const saved = await one.contracts(F.id, '/moved', base);
  const snap = await w.snap();

  expect(await w.fileOf(F.id)).toBe('schemas/billing-2.json');
  expect(ok(saved).aside).toBe(w.path(COPY.replace('billing.', 'billing-2.')));
  expect(snap[COPY.replace('billing.', 'billing-2.')]).toBe(latin(AFTER));
  expect(JSON.parse(await w.get(NEXT))).toEqual(contractsOf(F.id, '/moved'));
  expect(snap[PLACE]).toBe(latin(FILE_F));
});
