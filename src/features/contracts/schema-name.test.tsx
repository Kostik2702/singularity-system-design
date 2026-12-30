// SSD-872: the path and the "Start over" question name the open schema by its record in the project (FR-1, FR-3).
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ContractsScreen } from './contracts-screen';
import { frame, http, mount, newStore, webApi } from './test-support';

afterEach(cleanup);

const [nodes, edges] = webApi();
const selection = { kind: 'edge', edgeId: 'e1' } as const;

function store() {
  return newStore([...nodes], [...edges], { e1: [http('c1', { title: 'Token' })] });
}

function trail() {
  return screen.getByRole('navigation', { name: 'trail', hidden: true }).textContent;
}

function record(name: string) {
  return (id: string) => (id === 'sch_1' ? name : 'Other');
}

describe('the name of the open schema in the contracts view (SSD-872)', () => {
  it('a new name of the record reaches the open editor: same field, focus and caret', async () => {
    const user = userEvent.setup();
    const shared = store();
    const view = mount(shared, selection, { schemaNameOf: record('Payments') });

    await user.click(await screen.findByRole('button', { name: /^Token/ }));
    expect(trail()).toBe('Payments / Web App → API · HTTP / Token');
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: /^Path/ });

    await user.clear(field);
    await user.type(field, '/pay');
    field.setSelectionRange(2, 2);

    view.rerender(
      <ContractsScreen
        store={shared}
        selection={selection}
        renderFrame={frame}
        onExit={view.onExit}
        onRetry={view.onRetry}
        onStartOver={view.onStartOver}
        onSelectionChange={view.onSelectionChange}
        schemaNameOf={record('Billing')}
      />,
    );

    expect(trail()).toBe('Billing / Web App → API · HTTP / Token');
    expect(screen.getByRole('textbox', { name: /^Path/ })).toBe(field);
    expect(field.value).toBe('/pay');
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(2);
  });

  it.each([
    ['the record names it', record('Payments'), 'Payments'],
    ['there is no record: the name of the document', () => undefined, 'Orders'],
  ])('the path and the "Start over" question, %s', async (_case, schemaNameOf, name) => {
    const user = userEvent.setup();
    const damaged = newStore([...nodes], [...edges], {
      code: 'corrupt',
      path: 'schemas/a.contracts.json',
    } as never);

    mount(damaged, selection, { schemaNameOf });
    await user.click(await screen.findByRole('button', { name: 'Start over' }));
    expect(trail()?.split(' / ')[0]).toBe(name);
    expect(screen.getByRole('dialog').textContent).toContain(`“${name}”`);
  });
});
