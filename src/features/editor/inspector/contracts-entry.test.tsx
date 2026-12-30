import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { InspectorEntry } from '@/common/types/features/editor/inspector/inspector-view';
import { initI18n, setLanguage } from '@/i18n';
import { ContractsEntry } from './contracts-entry';

beforeAll(() => initI18n('en'));

afterEach(async () => {
  cleanup();
  await setLanguage('en');
});

function edge(count: number): InspectorEntry {
  return {
    kind: 'edge',
    selection: { kind: 'edge', edgeId: 'e1' },
    count,
  };
}

const chain: InspectorEntry = {
  kind: 'chain',
  selection: { kind: 'chain', queueId: 'q', edges: ['e2', 'e3'] },
  names: { first: 'Orders', second: 'Billing', queue: 'Kafka' },
};

function count() {
  return screen.getByTestId('contracts-entry-count');
}

describe('ContractsEntry', () => {
  it('shows the number of the index in the name and in the pill, and opens the edge', () => {
    const onOpen = vi.fn();

    render(<ContractsEntry entry={edge(3)} onOpen={onOpen} />);
    const button = screen.getByRole('button', { name: 'Contracts (3)' });

    expect(count().textContent).toBe('3');
    expect(count().getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith({ kind: 'edge', edgeId: 'e1' });
  });

  it('0 is shown as 0, in the faint colour', () => {
    render(<ContractsEntry entry={edge(0)} onOpen={vi.fn()} />);
    expect(count().textContent).toBe('0');
    expect(count().className).toContain('text-faint');
  });

  it('a number above 0 is not faint', () => {
    render(<ContractsEntry entry={edge(2)} onOpen={vi.fn()} />);
    expect(count().className).not.toContain('text-faint');
  });

  it.each([
    ['danger', 'danger'],
    ['warning', 'warning'],
  ] as const)('blocked %s: "!" instead of the number, the name says why', (blocked, tone) => {
    render(<ContractsEntry entry={edge(2)} blocked={blocked} onOpen={vi.fn()} />);
    const button = screen.getByTestId('contracts-entry');

    expect(button.getAttribute('aria-label')).toBe('Contracts (2): contracts file unavailable');
    expect(button.getAttribute('title')).toBe('Contracts (2): contracts file unavailable');
    expect(count().textContent).toBe('!');
    expect(count().className).toContain(tone);
  });

  it('the chain button names both ends and the queue, and opens the chain', () => {
    const onOpen = vi.fn();

    render(<ContractsEntry entry={chain} onOpen={onOpen} />);
    const button = screen.getByRole('button', { name: 'Contracts Orders ⇄ Billing via Kafka' });

    expect(
      screen.getByText('Only messages one of them publishes and the other reads.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('contracts-entry-count')).toBeNull();
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledWith({ kind: 'chain', queueId: 'q', edges: ['e2', 'e3'] });
  });

  it.each([
    ['danger', 'danger'],
    ['warning', 'warning'],
  ] as const)(
    'blocked %s chain: "!" pill, the name says why, title is the name',
    (blocked, tone) => {
      render(<ContractsEntry entry={chain} blocked={blocked} onOpen={vi.fn()} />);
      const button = screen.getByTestId('contracts-entry');
      const name = 'Contracts Orders ⇄ Billing via Kafka: contracts file unavailable';

      expect(button.getAttribute('aria-label')).toBe(name);
      expect(button.getAttribute('title')).toBe(name);
      expect(count().textContent).toBe('!');
      expect(count().getAttribute('aria-hidden')).toBe('true');
      expect(count().className).toContain(tone);
    },
  );

  it('not blocked chain: no pill, no title, the plain name', () => {
    render(<ContractsEntry entry={chain} blocked={null} onOpen={vi.fn()} />);
    const button = screen.getByTestId('contracts-entry');

    expect(button.getAttribute('aria-label')).toBe('Contracts Orders ⇄ Billing via Kafka');
    expect(button.hasAttribute('title')).toBe(false);
    expect(screen.queryByTestId('contracts-entry-count')).toBeNull();
  });

  it('a blocked chain still opens the chain', () => {
    const onOpen = vi.fn();

    render(<ContractsEntry entry={chain} blocked="danger" onOpen={onOpen} />);
    fireEvent.click(screen.getByTestId('contracts-entry'));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'chain', queueId: 'q', edges: ['e2', 'e3'] });
  });

  it('a selection that cannot open the view gets the hint and no button (FR-04)', () => {
    render(<ContractsEntry entry={{ kind: 'hint', reason: 'tooMany' }} onOpen={vi.fn()} />);
    expect(screen.getByTestId('contracts-hint').textContent).toContain('Contracts open for one');
    expect(screen.queryByTestId('contracts-entry')).toBeNull();
  });

  it('nothing to open: nothing is drawn', () => {
    const { container } = render(<ContractsEntry entry={{ kind: 'none' }} onOpen={vi.fn()} />);

    expect(container.innerHTML).toBe('');
  });

  it.each(['ru', 'uk'] as const)(
    '%s: the name has no raw key and carries the number',
    async (language) => {
      await setLanguage(language);
      render(<ContractsEntry entry={edge(4)} onOpen={vi.fn()} />);
      const name = screen.getByTestId('contracts-entry').getAttribute('aria-label') ?? '';

      expect(name).toContain('4');
      expect(name).not.toMatch(/contracts\.|\{\{/);
    },
  );
});
