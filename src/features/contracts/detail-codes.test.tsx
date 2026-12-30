import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { detailSections } from './detail-model';

/** The codes shown in the errors table of the detail. */
function shown(form: string, errors: readonly Record<string, unknown>[]): unknown[] {
  // The websocket builder reads `message`; the other forms ignore it here
  const contract = { id: 'c', form, message: { name: 'ping', direction: 'forward' }, errors };

  return detailSections(contract as unknown as Contract)
    .flatMap((section) => section.items)
    .flatMap((item) => (item.kind === 'codes' ? item.rows.map((row) => row.code) : []));
}

describe('error keys of the form in the detail (SSD-803)', () => {
  const FOREIGN = [404, '404', null, { a: 1 }, ['NOT_FOUND'], true];

  for (const form of ['data', 'async', 'websocket', 'generic']) {
    it(`${form}: the own code only, a status of any value is not read`, () => {
      for (const status of FOREIGN) {
        expect(shown(form, [{ id: 'e1', status, description: 'нет' }])).toEqual(['']);
        expect(shown(form, [{ id: 'e1', code: 'E_SIZE', status }])).toEqual(['E_SIZE']);
        expect(shown(form, [{ id: 'e1', code: '', status }])).toEqual([]);
      }
    });
  }

  it('grpc: the status only, a code of any value is not read', () => {
    for (const code of [5, '5', '', null, { a: 1 }]) {
      expect(shown('grpc', [{ id: 'e1', status: 'ABORTED', code }])).toEqual(['ABORTED']);
    }
  });
});

function sectionsOf(contract: Record<string, unknown>) {
  return detailSections({ id: 'c', ...contract } as unknown as Contract);
}

function outcomes(contract: Record<string, unknown>, key: string): string[] {
  return sectionsOf(contract)
    .filter((section) => section.key === key)
    .flatMap((section) => section.items)
    .flatMap((item) => (item.kind === 'outcome' ? [`${item.code} ${item.description}`] : []));
}

describe('HTTP responses in the detail (SSD-814)', () => {
  const responses = [
    { id: 'a', status: 401 },
    { id: 'b', status: 200, description: 'первый' },
    { id: 'c', description: 'прочее' },
    { id: 'd', status: 400 },
    { id: 'e', status: 200, description: 'второй' },
  ];

  it('are ascending by code, the one without a code last; errors apart; the contract is not sorted', () => {
    const contract = { form: 'http', responses: [...responses] };

    expect(outcomes(contract, 'responses')).toEqual(['200 первый', '200 второй', ' прочее']);
    expect(outcomes(contract, 'errors')).toEqual(['400 ', '401 ']);
    expect(contract.responses).toEqual(responses);
  });
});

describe('empty rows in the detail (SSD-833)', () => {
  it('a response with nothing filled in is not shown, any one filled part keeps it', () => {
    const blank = { id: 'x', description: ' \n ', headers: [], body: [], example: '  ' };

    expect(sectionsOf({ form: 'http', responses: [{ id: 'y' }, blank] })).toEqual([]);

    for (const part of [{ status: 0 }, { headers: [{ id: 'f' }] }, { example: '1' }]) {
      const contract = { form: 'http', responses: [{ id: 'x', ...part }] };

      expect(sectionsOf(contract)).toHaveLength(1);
    }
  });

  it('an error row with only an id or blanks is not shown, and no heading is left', () => {
    const errors = [{ id: 'e1' }, { id: 'e2', code: ' ', description: '  ' }];

    expect(sectionsOf({ form: 'data', errors })).toEqual([]);
    expect(shown('data', [...errors, { id: 'e3', description: 'сбой' }])).toEqual(['']);
    expect(shown('grpc', [{ id: 'e1', code: '5' }])).toEqual([]);
  });
});
