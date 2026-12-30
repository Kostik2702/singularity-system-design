import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createNode } from '@/model/fixtures-graph';
import { createEdge, mount, newStore, rowButton } from '@/features/contracts/test-support';

afterEach(cleanup);

const service = Array.from({ length: 20 }, () => 'abcdefghi').join('.');

describe('a long name of an unnamed gRPC call does not stretch the view', () => {
  it('the title and the announcement wrap a value without spaces', async () => {
    const user = userEvent.setup();
    const contract = { id: 'c1', form: 'grpc', service, method: 'Login', call: 'unary' };

    mount(
      newStore(
        [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
        [createEdge({ id: 'e1', type: 'grpc', from: 'a', to: 'b' })],
        { e1: [contract as Contract] },
      ),
      { kind: 'edge', edgeId: 'e1' },
    );
    await user.click(rowButton((await screen.findAllByTestId('contract-row'))[0]!));
    // `jsdom` does no layout: wrapping is held by the class, the width was checked in a browser
    const title = screen.getByRole('heading', { level: 2 });

    expect(title.textContent).toBe(`${service}.Login`);
    expect(title.classList.contains('wrap-anywhere')).toBe(true);
    const said = screen.getByTestId('contracts-announcement');

    expect(said.textContent).toContain(service);
    expect(said.classList.contains('wrap-anywhere')).toBe(true);
  });
});
