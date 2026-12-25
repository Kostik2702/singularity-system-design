import { describe, expect, it } from 'vitest';
import type { Contract } from '../../model';
import { detailSections } from './detail-model';

/** The codes shown in the errors table of the detail. */
const shown = (form: string, errors: readonly Record<string, unknown>[]): unknown[] => {
  // the websocket builder reads `message`; the other forms ignore it here
  const contract = { id: 'c', form, message: { name: 'ping', direction: 'forward' }, errors };
  return detailSections(contract as unknown as Contract)
    .flatMap((s) => s.items)
    .flatMap((i) => (i.kind === 'codes' ? i.rows.map((r) => r.code) : []));
};

describe('error keys of the form in the detail (SSD-803)', () => {
  const FOREIGN = [404, '404', null, { a: 1 }, ['NOT_FOUND'], true];

  for (const form of ['data', 'async', 'websocket', 'generic']) {
    it(`${form}: the own code only, a status of any value is not read`, () => {
      for (const status of FOREIGN) {
        expect(shown(form, [{ id: 'e1', status, description: 'нет' }])).toEqual(['']);
        expect(shown(form, [{ id: 'e1', code: 'E_SIZE', status }])).toEqual(['E_SIZE']);
        expect(shown(form, [{ id: 'e1', code: '', status }])).toEqual(['']);
      }
    });
  }

  it('grpc: the status only, a code of any value is not read', () => {
    for (const code of [5, '5', '', null, { a: 1 }]) {
      expect(shown('grpc', [{ id: 'e1', status: 'ABORTED', code }])).toEqual(['ABORTED']);
    }
  });
});
