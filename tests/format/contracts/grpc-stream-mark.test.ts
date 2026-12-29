// SSD-487 witness (finding D-1): a server-streaming gRPC contract with no response name and no statuses —
// criterion 7 «gRPC-поток помечен», ux.md §2.2 «поток … у стрелки той стороны», FR-52, FR-12 «вид вызова, если не unary».
import { expect, it } from 'vitest';
import { describeContract, readContract } from '../../../src/model/contracts/forms';

it.each(['server-streaming', 'bidi-streaming'])(
  'D-1 %s without response name and statuses keeps the server stream mark',
  (call) => {
    const r = readContract({
      id: 'c',
      form: 'grpc',
      service: 'feed.v1.Feed',
      method: 'Watch',
      call,
    });

    expect(r.known).toBe(true);
    const d = describeContract(r, 'grpc');
    const serverStream = d.flow!.arrows.some((a) => a.dir === 'backward' && a.stream);

    expect(serverStream, JSON.stringify(d)).toBe(true);
  },
);
