import { describe, expect, it } from 'vitest';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { ContractWarning } from '@/common/types/model/contracts/contract-form';
import { warningText } from './detail-model';

const t = ((key: string) => key) as unknown as Translate;

describe('warningText: repeated status', () => {
  it('an HTTP response (path responses) gives "Code repeats"', () => {
    const warning: ContractWarning = {
      code: 'duplicate_status',
      path: ['responses', { id: 'r1' }, 'status'],
      params: { status: 200 },
    };

    expect(warningText(warning, t)).toBe('warn.duplicateCode');
  });

  it('a gRPC error (path errors) gives the former "Status repeats"', () => {
    const warning: ContractWarning = {
      code: 'duplicate_status',
      path: ['errors', { id: 'e1' }, 'status'],
      params: { status: 'NOT_FOUND' },
    };

    expect(warningText(warning, t)).toBe('warn.duplicateStatus');
  });

  it('another code with the responses path does not change', () => {
    const warning: ContractWarning = {
      code: 'status_range',
      path: ['responses', { id: 'r1' }, 'status'],
    };

    expect(warningText(warning, t)).toBe('warn.codeRange');
  });
});
