import { describe, expect, it } from 'vitest';
import type { ContractWarning } from '../../model/contracts/forms';
import { warningText } from './detail-model';
import type { T } from './use-t';

const t = ((key: string) => key) as unknown as T;

describe('warningText: повтор статуса (SSD-695)', () => {
  it('ответ HTTP (путь responses) - «Код повторяется»', () => {
    const w: ContractWarning = {
      code: 'duplicate_status',
      path: ['responses', { id: 'r1' }, 'status'],
      params: { status: 200 },
    };

    expect(warningText(w, t)).toBe('warn.duplicateCode');
  });

  it('ошибка gRPC (путь errors) - прежнее «Статус повторяется»', () => {
    const w: ContractWarning = {
      code: 'duplicate_status',
      path: ['errors', { id: 'e1' }, 'status'],
      params: { status: 'NOT_FOUND' },
    };

    expect(warningText(w, t)).toBe('warn.duplicateStatus');
  });

  it('другой код с путём responses не меняется', () => {
    const w: ContractWarning = {
      code: 'status_range',
      path: ['responses', { id: 'r1' }, 'status'],
    };

    expect(warningText(w, t)).toBe('warn.codeRange');
  });
});
