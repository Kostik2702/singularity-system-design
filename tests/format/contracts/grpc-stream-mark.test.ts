// SSD-487 witness (finding D-1): a server-streaming gRPC contract with no response name and no statuses —
// criterion 7 «gRPC-поток помечен», ux.md §2.2 «поток … у стрелки той стороны», FR-52, FR-12 «вид вызова, если не unary».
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
    const serverStream = description.flow!.arrows.some(
      (arrow) => arrow.direction === 'backward' && arrow.isStream,
    );

    expect(serverStream, JSON.stringify(description)).toBe(true);
  },
);
