import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { markExactNumbers } from '@/model/contracts/light';
import { createNode } from '@/model/fixtures-graph';
import { createEdge, http, mount, newStore, rowButton } from '@/features/contracts/test-support';

afterEach(cleanup);

const nodes = [createNode('a', 'client', 'Web App'), createNode('b', 'service', 'API')];

/** Mounts the only contract of the link and opens its detail. */
async function openDetail(contract: Contract, type = 'http') {
  const user = userEvent.setup();

  mount(newStore(nodes, [createEdge({ id: 'e1', type, from: 'a', to: 'b' })], { e1: [contract] }), {
    kind: 'edge',
    edgeId: 'e1',
  });
  await user.click(rowButton(await screen.findByTestId('contract-row')));

  return { user, detail: await screen.findByTestId('contract-detail') };
}

function sectionOf(detail: HTMLElement, key: string): HTMLElement {
  const found = detail.querySelector<HTMLElement>(`[data-section="${key}"]`);

  if (found === null) {
    throw new Error(`no section ${key}`);
  }

  return found;
}

const chat = {
  id: 'w1',
  form: 'websocket',
  message: { name: 'join', direction: 'forward' },
  replies: [
    { id: 'r1', name: 'ack', direction: 'forward', when: '  on success  ' },
    { id: 'r2', name: 'kick', direction: 'backward', when: 'on ban' },
  ],
} as Contract;

/** The text under the arrow that carries the tag. */
function captionUnder(detail: HTMLElement, tag: string): string {
  const steps = within(detail).getAllByRole('listitem');
  const step = steps.find((item) => within(item).queryByText(tag) !== null);

  return step?.querySelector(':scope > .text-caption')?.textContent ?? '';
}

describe('captions under the arrows of the detail', () => {
  it('gives each direction the note of its own replies, trimmed', async () => {
    const { detail } = await openDetail(chat, 'websocket');

    expect(captionUnder(detail, 'ack')).toBe('on success');
    expect(captionUnder(detail, 'kick')).toBe('on ban');
  });
});

describe('outcome tags of the detail', () => {
  it('shows every status, not the first six', async () => {
    const statuses = [200, 201, 202, 203, 204, 205, 206, 207];
    const responses = statuses.map((status) => ({ id: `r${status}`, status, description: 'ok' }));

    const { detail } = await openDetail(http('c1', { responses }));

    const flow = within(detail).getByRole('list');

    expect(within(flow).getByText('207')).toBeTruthy();
    expect(within(flow).queryByText('+2')).toBeNull();
  });
});

describe('a contract without a scheme', () => {
  it('keeps a number beyond the JavaScript precision digit for digit', async () => {
    const text = '{"id":"c1","form":"future","limit":12345678901234567891}';

    const { detail } = await openDetail(JSON.parse(markExactNumbers(text)) as Contract);

    expect(detail.querySelector('pre')?.textContent).toContain('"limit": 12345678901234567891');
  });
});

describe('sections of the detail', () => {
  it('marks only the required fields', async () => {
    const body = [
      { id: 'p1', name: 'login', type: 'string', required: true },
      { id: 'p2', name: 'nickname', type: 'string' },
    ];

    const { detail } = await openDetail(http('c1', { body }));

    const [, login, nickname] = within(detail).getAllByRole('row');

    expect(login?.textContent).toContain('required');
    expect(nickname?.textContent).not.toContain('required');
  });

  it.each([
    ['{"a":1}', 0],
    ['not json {', 1],
  ])('warns about the example %s %i times', async (example, count) => {
    const { detail } = await openDetail(http('c1', { example }));

    const request = sectionOf(detail, 'request');

    expect(within(request).queryAllByText('example is not JSON')).toHaveLength(count);
  });

  it('sets the content type of the request in a monospaced face', async () => {
    const { detail } = await openDetail(http('c1', { contentType: 'application/xml' }));

    expect(within(detail).getByText('application/xml').className).toContain('font-mono');
  });
});

describe('the head of the detail', () => {
  it('does not repeat a signature that is already the title', async () => {
    const { detail } = await openDetail(http('c1'));

    const head = within(detail).getByRole('banner');

    expect(within(head).getAllByText('POST /oauth/token')).toHaveLength(1);
  });
});

describe('responsibility of the sides', () => {
  it('leaves the reading section out while the contract is edited', async () => {
    const contract = http('c1', { responsibility: { from: 'sends the form', to: 'checks it' } });
    const { user } = await openDetail(contract);

    expect(screen.queryByText('API is responsible for')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Edit' }));

    expect(screen.getByTestId('contract-editor')).toBeTruthy();
    expect(screen.queryByText('API is responsible for')).toBeNull();
  });
});
