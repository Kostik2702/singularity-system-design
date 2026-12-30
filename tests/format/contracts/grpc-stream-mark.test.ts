// A server-streaming gRPC contract with no response name and no statuses must still mark the stream, see
// docs/contracts/ux.md
import { expect, it } from 'vitest';
import { describeContract, readContract } from '@/model/contracts/forms';

it.each(['server-streaming', 'bidi-streaming'])(
  'D-1 %s without response name and statuses keeps the server stream mark',
  (call) => {
    const result = readContract({
      id: 'c',
      form: 'grpc',
      service: 'feed.v1.Feed',
      method: 'Watch',
      call,
    });

    expect(result.isKnown).toBe(true);
    const description = describeContract(result, 'grpc');
    const isServerStream = description.flow!.arrows.some(
      (arrow) => arrow.direction === 'backward' && arrow.isStream,
    );

    expect(isServerStream, JSON.stringify(description)).toBe(true);
  },
);
