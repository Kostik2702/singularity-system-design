// @vitest-environment node
// SSD-804 (tester): another program puts the contracts of F at the place right before every single call an operation
// makes to the storage. Afterwards those bytes lie at the place or in a copy. The moments where they are lost are typed
// by hand and nothing else may appear among them: the operation has read the place already (Р-20 for a write, Р-18 for a
// deletion), or it does not read it at all, the contracts being its own (G-5).
import { afterEach, describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/contracts';
import { contractsOf, ok, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { Op, Window, World } from '@tests/storage/stale-project/support';
import {
  SCHEMA_F,
  FILE_F,
  KINDS,
  SCHEMA_M,
  SCHEMA_O,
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
  prepare?: (world: World, one: Window) => Promise<void>;
  act: (one: Window, base: ContractsBase) => Promise<{ ok: boolean }>;
  /** The calls before which the change is lost. */
  lost: string[];
  place?: string;
}
const COPYING = ['list schemas', `writeBytes ${COPY}`, `writeText ${PLACE}`];

function write(one: Window, base: ContractsBase) {
  return one.contracts(SCHEMA_M.id, '/m', base);
}

const NEXT = 'schemas/billing-2.contracts.json';
const CASES: Record<string, Case> = {
  'a write, F lay there': { there: FILE_F, act: write, lost: COPYING },
  'a write, nothing lay there': { there: null, act: write, lost: [`writeText ${PLACE}`] },
  'a write, the third schema lay there': { there: theirs('sch_t'), act: write, lost: COPYING },
  'a write after a refusal (base unsure)': {
    there: theirs(SCHEMA_M.id),
    act: (one) => write(one, { kind: 'unsure' } as ContractsBase),
    lost: [`writeText ${PLACE}`],
  },
  'a write over the own contracts': {
    there: theirs(SCHEMA_M.id),
    act: (one) => write(one, one.ours(SCHEMA_M.id)),
    // G-5: the place is not read
    lost: ['readText project.json', `readBytes ${SHEET}`, `writeText ${PLACE}`],
  },
  'start over': { there: FILE_F, act: (one) => one.startOver(SCHEMA_M.id), lost: COPYING },
  'a deletion, its contracts lay there': {
    there: theirs(SCHEMA_M.id),
    act: (one) => one.drop(SCHEMA_M.id),
    lost: [`remove ${SHEET}`, `remove ${PLACE}`],
  },
  'a deletion, F lay there': { there: FILE_F, act: (one) => one.drop(SCHEMA_M.id), lost: [] },
};

/** One pass; `count` = 0: nothing is changed, the calls are counted. */
async function pass(kind: (typeof KINDS)[number], one: Case, count: number) {
  const place = one.place ?? PLACE;
  const world = await shop(kind, [SCHEMA_M, SCHEMA_O]);

  if (one.there !== null) {
    await putBytes(world, place, one.there);
  }

  const window = await world.open();
  const base = (await read(window, SCHEMA_M.id)) as ContractsBase;

  await one.prepare?.(world, window);
  window.storage.log = [];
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
    const own = window.storage[op].bind(window.storage) as (...args: unknown[]) => Promise<unknown>;

    (window.storage as unknown as Record<string, unknown>)[op] = async (...args: unknown[]) => {
      calls.push(`${op} ${String(args[0]).slice(world.dir.length + 1)}`);

      if (calls.length === count) {
        await putBytes(world, place, AFTER);
      }

      return own(...args);
    };
  }

  await one.act(window, base);

  return { world, calls };
}

describe.each(KINDS)('%s', (kind) => {
  it.each(Object.keys(CASES))('%s', async (label) => {
    const one = CASES[label]!;
    const total = (await pass(kind, one, 0)).calls.length;

    expect(total).toBeGreaterThanOrEqual(4);
    const lost: string[] = [];

    for (let index = 1; index <= total; index += 1) {
      const { world, calls } = await pass(kind, one, index);
      const files = Object.entries(await world.snap());
      const kept = files.some(
        ([relativePath, bytes]) => /\.contracts\./.test(relativePath) && bytes === latin(AFTER),
      );

      if (!kept) {
        lost.push(calls[index - 1]!);
      }
      // what lay there before the change is what another program wrote over; the application never lost F on its own
    }

    expect([...new Set(lost)]).toEqual(one.lost);
  });
});

it('S-20 the schema moves to another name: the contracts of another branch there go to a copy', async () => {
  // the entry and the files of F are gone, M has the name; billing-2.json is of F already, contracts of G beside it
  const world = await shop('memory', [SCHEMA_F, SCHEMA_O]);

  await putBytes(world, PLACE, FILE_F);
  const one = await world.open();

  expect((await read(one, SCHEMA_F.id)).kind).toBe('ours');
  await world.put(SHEET, toJsonText(schemaOf(SCHEMA_M.id, 'Billing')));
  await world.put('schemas/billing-2.json', toJsonText(schemaOf(SCHEMA_F.id, 'Billing')));
  await putBytes(world, NEXT, AFTER);
  await world.edit((all) =>
    all.map((entry) => (entry.id === SCHEMA_F.id ? { ...entry, id: SCHEMA_M.id } : entry)),
  );
  ok(await one.save(SCHEMA_F.id, 'edit'));
  const base = { kind: 'ours', file: PLACE } as ContractsBase;
  const saved = await one.contracts(SCHEMA_F.id, '/moved', base);
  const snap = await world.snap();

  expect(await world.fileOf(SCHEMA_F.id)).toBe('schemas/billing-2.json');
  expect(ok(saved).aside).toBe(world.path(COPY.replace('billing.', 'billing-2.')));
  expect(snap[COPY.replace('billing.', 'billing-2.')]).toBe(latin(AFTER));
  expect(JSON.parse(await world.get(NEXT))).toEqual(contractsOf(SCHEMA_F.id, '/moved'));
  expect(snap[PLACE]).toBe(latin(FILE_F));
});
