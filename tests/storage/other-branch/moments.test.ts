// @vitest-environment node
// Another program puts the contracts of F at the place right before every single call an operation makes: those
// bytes end up at the place or in a copy. The moments where they are lost are typed by hand, and no other may appear:
// the operation has asked about the place for the last time, or does not ask at all.
import { afterEach, describe, expect, it } from 'vitest';
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import { contractsOf, ok, schemaOf, toJsonText } from '@tests/storage/stale-project/support';
import type { LoggedOp, Window, World } from '@tests/storage/stale-project/support';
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
  'a write, F lay there': { there: FILE_F, act: write, lost: [`writeText ${PLACE}`] },
  'a write, nothing lay there': { there: null, act: write, lost: [`writeText ${PLACE}`] },
  'a write, the third schema lay there': {
    there: theirs('sch_t'),
    act: write,
    lost: [`writeText ${PLACE}`],
  },
  'a write over the own contracts, the mark of the base is unknown': {
    there: theirs(SCHEMA_M.id),
    act: (one, base) => write(one, { ...base, mark: null } as ContractsBase),
    lost: [`writeText ${PLACE}`],
  },
  'a write over the own contracts': {
    there: theirs(SCHEMA_M.id),
    act: write,
    // The place is not read, its mark is asked right before the write
    lost: [`writeText ${PLACE}`],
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
  const base = window.ours(SCHEMA_M.id);

  await one.prepare?.(world, window);
  window.storage.log = [];
  const calls: string[] = [];
  const ops: LoggedOp[] = [
    'fileMark',
    'readText',
    'readBytes',
    'writeText',
    'writeBytes',
    'exists',
    'list',
    'remove',
  ];

  for (const op of ops) {
    const method = window.storage[op] as (...args: unknown[]) => Promise<unknown>;
    const own = method.bind(window.storage) as typeof method;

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
      const isKept = files.some(
        ([relativePath, bytes]) => /\.contracts\./.test(relativePath) && bytes === latin(AFTER),
      );

      if (!isKept) {
        lost.push(calls[index - 1]!);
      }
      // What lay there before the change is what another program wrote over; the application never lost F on its own
    }

    expect([...new Set(lost)]).toEqual(one.lost);
  });
});

it('the schema moves to another name: the contracts of another branch there go to a copy', async () => {
  // The entry and the files of F are gone, M has the name; billing-2.json is of F already, contracts of G beside it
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
  const base = one.ours(SCHEMA_F.id);
  const saved = await one.contracts(SCHEMA_F.id, '/moved', base);
  const snap = await world.snap();

  expect(await world.fileOf(SCHEMA_F.id)).toBe('schemas/billing-2.json');
  expect(ok(saved).aside).toBe(world.path(COPY.replace('billing.', 'billing-2.')));
  expect(snap[COPY.replace('billing.', 'billing-2.')]).toBe(latin(AFTER));
  expect(JSON.parse(await world.get(NEXT))).toEqual(contractsOf(SCHEMA_F.id, '/moved'));
  expect(snap[PLACE]).toBe(latin(FILE_F));
});
