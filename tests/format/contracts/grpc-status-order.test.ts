// @vitest-environment node
// SSD-466 CT-T1 (the S4 note from the SSD-487 check): the full order of the 16 gRPC statuses and the sort of
// `errors` in a gRPC contract. Expected order is written by hand from the gRPC status code table (codes 1..16).
import { describe, expect, it } from 'vitest';
import { GRPC_STATUSES } from '@/model/contracts';
import { describeContract, readContract } from '@/model/contracts/forms';

const BY_NUMERIC_CODE = [
  'CANCELLED', // 1
  'UNKNOWN', // 2
  'INVALID_ARGUMENT', // 3
  'DEADLINE_EXCEEDED', // 4
  'NOT_FOUND', // 5
  'ALREADY_EXISTS', // 6
  'PERMISSION_DENIED', // 7
  'RESOURCE_EXHAUSTED', // 8
  'FAILED_PRECONDITION', // 9
  'ABORTED', // 10
  'OUT_OF_RANGE', // 11
  'UNIMPLEMENTED', // 12
  'INTERNAL', // 13
  'UNAVAILABLE', // 14
  'DATA_LOSS', // 15
  'UNAUTHENTICATED', // 16
];

function grpc(statuses: string[]) {
  return describeContract(
    readContract({
      id: 'c',
      form: 'grpc',
      service: 'a.v1.A',
      method: 'M',
      call: 'unary',
      errors: statuses.map((status, i) => ({ id: `g${i}`, status })),
    }),
    'grpc',
  );
}

describe('gRPC statuses: order of the 16 codes', () => {
  it('GRPC_STATUSES is the 16 statuses without OK in the order of their numeric codes', () => {
    expect([...GRPC_STATUSES]).toEqual(BY_NUMERIC_CODE);
  });

  it('errors in reverse order come out in numeric-code order, in outcomes and in the flow tags', () => {
    const description = grpc([...BY_NUMERIC_CODE].reverse());

    expect(description.outcomes.errors).toEqual(BY_NUMERIC_CODE);
    expect(description.flow!.arrows[0]!.tags.map((tag) => tag.text)).toEqual(BY_NUMERIC_CODE);
    expect(description.flow!.arrows[0]!.tags.every((tag) => tag.tone === 'danger')).toBe(true);
  });

  it('INTERNAL (13) goes before UNAVAILABLE (14) whichever way they arrive; and so does every adjacent pair', () => {
    expect(grpc(['UNAVAILABLE', 'INTERNAL']).outcomes.errors).toEqual(['INTERNAL', 'UNAVAILABLE']);
    expect(grpc(['INTERNAL', 'UNAVAILABLE']).outcomes.errors).toEqual(['INTERNAL', 'UNAVAILABLE']);

    for (let i = 0; i + 1 < BY_NUMERIC_CODE.length; i++) {
      const pair = [BY_NUMERIC_CODE[i + 1]!, BY_NUMERIC_CODE[i]!];

      expect(grpc(pair).outcomes.errors).toEqual([BY_NUMERIC_CODE[i], BY_NUMERIC_CODE[i + 1]]);
    }
  });

  it('a shuffled input (fixed permutation) gives the same order; an unlisted status goes after the known ones', () => {
    const shuffled = [13, 2, 15, 0, 9, 4, 11, 6, 1, 14, 7, 3, 12, 5, 10, 8].map(
      (i) => BY_NUMERIC_CODE[i]!,
    );

    expect(new Set(shuffled).size).toBe(16);
    expect(grpc(shuffled).outcomes.errors).toEqual(BY_NUMERIC_CODE);
    expect(grpc(['MY_NEW_STATUS', 'UNAVAILABLE', 'CANCELLED']).outcomes.errors).toEqual([
      'CANCELLED',
      'UNAVAILABLE',
      'MY_NEW_STATUS',
    ]);
  });
});
