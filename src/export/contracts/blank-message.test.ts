import { describe, expect, it } from 'vitest';
import { emptyContractsFile } from '../../model/contracts';
import { blankSchema } from '../../model/fixtures';
import { RU_LABELS } from './labels.fixture';
import { createContractsMarkdown } from './render';

const EDGE = { id: 'e_g', type: 'grpc', from: { node: 'n_web' }, to: { node: 'n_auth' } };
const NODES = [
  { id: 'n_web', type: 'client', name: 'Web App' },
  { id: 'n_auth', type: 'service', name: 'Auth Service' },
];

/** The document of one gRPC contract with the given request part. */
function documentOf(request: Record<string, unknown>) {
  const contract = { id: 'g', form: 'grpc', service: 'S', method: 'M', call: 'unary', request };
  const schema = blankSchema({ nodes: NODES, edges: [EDGE] });
  const contracts = { ...emptyContractsFile('s'), edges: { e_g: [contract] } };
  const names = new Map(NODES.map((node) => [node.id, node.name] as const));

  return createContractsMarkdown(RU_LABELS).render(schema, contracts, names);
}

describe('gRPC part with a message name of spaces', () => {
  const fields = [{ id: 'f1', name: 'login', type: 'string' }];

  it('is exported as a part without a message name', () => {
    const exported = documentOf({ message: '   ', fields });

    expect(exported).toEqual(documentOf({ fields }));
  });
});
