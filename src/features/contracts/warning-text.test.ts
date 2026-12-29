import { describe, expect, it } from 'vitest';
import type { Translate } from '../../common/types/features/contracts/translate';
import type { ContractWarning } from '../../common/types/model/contracts/contract-form';
import { warningText } from './detail-model';

const t = ((key: string) => key) as unknown as Translate;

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
