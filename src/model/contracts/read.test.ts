import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { emptyContractsFile } from './file';
import { readContract, readEdgeContracts } from './read';

function http(extra: Record<string, unknown> = {}) {
  return {
    id: 'c_1',
    form: 'http',
    method: 'POST',
    path: '/oauth/token',
    ...extra,
  };
}

describe('readContract', () => {
  it('reads a contract of a known form into its type, keeping unknown keys at every level', () => {
    const raw = http({
      futureKey: { a: 1 },
      body: [{ id: 'p_1', name: 'login', type: 'string', required: true, futureField: [1] }],
      responses: [{ id: 'r_1', status: 200, futureResp: true }],
    });
    const read = readContract(raw);

    expect(read.isKnown).toBe(true);

    if (read.isKnown) {
      expect(read.contract).toStrictEqual(raw);
      expect(read.contract).toMatchObject({ futureKey: { a: 1 } });
    }
  });

  it.each([
    ['http', http()],
    ['grpc', { id: 'c', form: 'grpc', service: 'S', method: 'M', call: 'unary' }],
    ['websocket', { id: 'c', form: 'websocket', message: { name: 'm', direction: 'forward' } }],
    ['async', { id: 'c', form: 'async', name: 'n', direction: 'backward' }],
    ['data', { id: 'c', form: 'data', operation: 'read', object: 'o' }],
    ['generic', { id: 'c', form: 'generic', operation: 'op' }],
  ])('reads the minimal %s contract', (form, raw) => {
    const read = readContract(raw);

    expect(read.isKnown && read.contract.form).toBe(form);
  });

  it('keeps a value of an enumeration that this version does not know (3.1)', () => {
    const read = readContract(http({ method: 'PROPFIND' }));

    expect(read.isKnown && read.contract).toMatchObject({ method: 'PROPFIND' });
    const grpc = readContract({
      id: 'c',
      form: 'grpc',
      service: 'S',
      method: 'M',
      call: 'future-call',
    });

    expect(grpc.isKnown).toBe(true);
  });

  it('gives a contract of an unknown form back as the very same object (FR-95)', () => {
    const raw = { id: 'c_9', form: 'graphql', query: 'x', nested: { a: [1] } };
    const read = readContract(raw);

    expect(read).toEqual({ isKnown: false, raw, reason: 'unknown_form' });
    expect(read.isKnown === false && read.raw).toBe(raw);
  });

  it('gives a damaged contract back as the very same object, with the reason "invalid"', () => {
    const damaged = [
      http({ method: 7 }), // Wrong type
      { id: 'c', form: 'http', method: 'GET' }, // Required part missing
      http({ id: '' }),
      http({ body: [{ id: 'p', name: 'x' }] }), // Field without a type
      { id: 'c', form: 'websocket', message: { name: 'm', direction: 'sideways' } },
      { id: 'c', form: 'websocket' },
      { form: 'generic', operation: 'x' }, // No id
      { id: 'c', operation: 'x' }, // No form
      { id: 'c', form: 7 },
    ];

    for (const raw of damaged) {
      const read = readContract(raw);

      expect(read, JSON.stringify(raw)).toEqual({ isKnown: false, raw, reason: 'invalid' });
      expect(read.isKnown === false && read.raw).toBe(raw);
    }
  });

  it('does not take keys of Object.prototype for forms', () => {
    for (const form of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const raw = { id: 'c', form };

      expect(readContract(raw), form).toEqual({ isKnown: false, raw, reason: 'unknown_form' });
    }
  });

  it('gives what is not an object back as it is, "invalid"', () => {
    for (const raw of [null, undefined, 'text', 7, true, [], [http()]]) {
      const read = readContract(raw);

      expect(read.isKnown).toBe(false);
      expect(read.isKnown === false && read.reason).toBe('invalid');
      expect(read.isKnown === false && read.raw).toBe(raw);
    }
  });

  it('does not change the object it reads', () => {
    const raw = http({ responses: [{ id: 'r', status: 200 }] });
    const before = JSON.stringify(raw);

    readContract(raw);
    expect(JSON.stringify(raw)).toBe(before);
  });
});

describe('readEdgeContracts', () => {
  const doc = (list: unknown[]): ContractsFile => ({
    ...emptyContractsFile('sch_a'),
    edges: { e_1: list },
  });

  it('reads all contracts of the edge in the order of the file', () => {
    const first = http({ id: 'c_a' });
    const second = { id: 'c_b', form: 'future' };
    const contract = http({ id: 'c_c', method: 1 });
    const reads = readEdgeContracts(doc([first, second, contract]), 'e_1');

    expect(reads.map((result) => (result.isKnown ? 'known' : result.reason))).toEqual([
      'known',
      'unknown_form',
      'invalid',
    ]);
    expect(reads[1]).toMatchObject({ raw: second });
    expect(reads[2]).toMatchObject({ raw: contract });
  });

  it('gives an empty list for an edge without contracts', () => {
    expect(readEdgeContracts(doc([]), 'e_1')).toEqual([]);
    expect(readEdgeContracts(doc([http()]), 'e_other')).toEqual([]);
  });

  it('marks the second and later contract with a repeated id as duplicate_id, the first stays', () => {
    const first = http({ id: 'c_1' });
    const second = http({ id: 'c_1', path: '/other' });
    const third = { id: 'c_1', form: 'future' };
    const reads = readEdgeContracts(doc([first, second, http({ id: 'c_2' }), third]), 'e_1');

    expect(reads.map((result) => (result.isKnown ? 'known' : result.reason))).toEqual([
      'known',
      'duplicate_id',
      'known',
      'duplicate_id',
    ]);
    // The duplicate is handed back as the very object of the file, so it is written back unchanged
    expect(reads[1]).toEqual({ isKnown: false, raw: second, reason: 'duplicate_id' });
    expect(reads[1]!.isKnown === false && reads[1]!.raw).toBe(second);
  });

  it('does not count ids across edges', () => {
    const file: ContractsFile = {
      ...emptyContractsFile('sch_a'),
      edges: { e_1: [http({ id: 'c_1' })], e_2: [http({ id: 'c_1' })] },
    };

    expect(readEdgeContracts(file, 'e_1')[0]!.isKnown).toBe(true);
    expect(readEdgeContracts(file, 'e_2')[0]!.isKnown).toBe(true);
  });

  it('does not stumble over entries that are not objects, nor treat them as an id owner', () => {
    const reads = readEdgeContracts(doc([null, 'x', http({ id: 'c_1' })]), 'e_1');

    expect(reads.map((result) => result.isKnown)).toEqual([false, false, true]);
  });
});

describe('read cache by record (NFR-06)', () => {
  const doc = (list: unknown[]): ContractsFile => ({
    ...emptyContractsFile('sch_a'),
    edges: { e_1: list },
  });

  it('returns the very same result for the same record and a new one for a changed record', () => {
    const record = http({ id: 'c_1' });
    const first = readContract(record);

    expect(readContract(record)).toBe(first);
    const edited = { ...record, path: '/changed' };
    const next = readContract(edited);

    expect(next).not.toBe(first);
    expect(next.isKnown && next.contract.form === 'http' && next.contract.path).toBe('/changed');
    // The old record still reads as before
    expect(first.isKnown && first.contract.form === 'http' && first.contract.path).toBe(
      '/oauth/token',
    );
  });

  it('keeps the results of unknown and damaged records too, as the very object of the file', () => {
    const future = { id: 'c_1', form: 'future' };
    const damaged = { id: 'c_2', form: 'http', method: 'NOPE' };

    expect(readContract(future)).toBe(readContract(future));
    expect(readContract(damaged)).toBe(readContract(damaged));
    const read = readContract(damaged);

    expect(!read.isKnown && read.raw).toBe(damaged);
  });

  it('does not cache a value that is not an object: such a read stays correct for every call', () => {
    expect(readContract(null)).toEqual({ isKnown: false, raw: null, reason: 'invalid' });
    expect(readContract('x')).toEqual({ isKnown: false, raw: 'x', reason: 'invalid' });
    expect(readContract([])).toEqual({ isKnown: false, raw: [], reason: 'invalid' });
  });

  it('rereads only the changed record of an edge when one of 200 is edited', () => {
    const records = Array.from({ length: 200 }, (_, i) => http({ id: `c_${i}` }));
    const before = readEdgeContracts(doc(records), 'e_1');
    const edited = records.map((record, i) =>
      i === 120 ? { ...record, path: '/edited' } : record,
    );
    const after = readEdgeContracts(doc(edited), 'e_1');
    const changed = after.flatMap((result, i) => (result === before[i] ? [] : [i]));

    expect(changed).toEqual([120]);
  });

  it('does not let the cache hide a repeated id: it is decided on the list, not on the record', () => {
    const one = http({ id: 'c_1' });

    expect(readEdgeContracts(doc([one]), 'e_1')[0]!.isKnown).toBe(true);
    const twice = readEdgeContracts(doc([one, one]), 'e_1');

    expect(twice.map((result) => (result.isKnown ? 'known' : result.reason))).toEqual([
      'known',
      'duplicate_id',
    ]);
    // The record read once as a duplicate reads as known again when it stands alone
    expect(readEdgeContracts(doc([one]), 'e_1')[0]!.isKnown).toBe(true);
  });
});
