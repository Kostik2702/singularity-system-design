// The sample text in an empty content type field must never become a value.
// The screen stands on a real project session with storage in memory.
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { createContractsMarkdown } from '@/export/contracts';
import { exportSchemaMarkdown } from '@/export/markdown';
import { ContractsScreen } from '@/features/contracts';
import { frame, rowButton } from '@/features/contracts/test-support';
import { contractsMarkdownLabels } from '@/features/export/contracts-labels';
import { ensureContractsNamespace, initI18n } from '@/i18n';
import { docOf, http, createWorld, type World } from '@tests/editor/session-contracts/support';

beforeAll(async () => {
  initI18n('en');
  await ensureContractsNamespace();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(cleanup);

const SAMPLE = 'application/json';

function field() {
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Content type' });
}

async function row() {
  return rowButton((await screen.findAllByTestId('contract-row'))[0]!);
}

function samples() {
  return [...document.querySelectorAll('[placeholder]')];
}

function exported(world: World) {
  const { schema, contracts } = world.open().store.getState();

  return exportSchemaMarkdown(
    schema,
    { nodes: 'N', edges: 'E', notes: 'Z', schemas: 'S', fields: {} },
    {
      doc: (contracts as { doc: ContractsFile }).doc,
      renderer: createContractsMarkdown(contractsMarkdownLabels()),
    },
  );
}

async function inFile(world: World) {
  return (JSON.parse(await world.onDisk()) as { edges: Record<string, object[]> }).edges['e1']![0]!;
}

async function showContracts() {
  const world = await createWorld({
    contracts: ({ alpha }) => docOf(alpha, { e1: [http('c1', { title: 'T' })], e2: [] }),
    index: { e1: 1 },
  });

  await act(async () => {
    await world.open().contracts.enter();
  });

  const { store, persistence } = world.open();

  render(
    <ContractsScreen
      store={store}
      selection={{ kind: 'edge', edgeId: 'e1' }}
      onSelectionChange={vi.fn()}
      onExit={vi.fn()}
      onRetry={vi.fn()}
      onStartOver={vi.fn(() => Promise.resolve(null))}
      renderFrame={frame}
    />,
  );

  return { world, store, persistence };
}

async function openEditor(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await row());
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
}

async function saveNow(persistence: { save: () => Promise<unknown> }) {
  await act(async () => {
    await persistence.save();
  });
}

function expectEmptyWithSample() {
  expect(field().value).toBe('');
  expect(field().getAttribute('placeholder')).toBe(SAMPLE);
}

describe('the sample in an empty "Content type"', () => {
  it('shows while the field is empty and does not reach the file, the export or the history', async () => {
    const user = userEvent.setup();
    const { world, store, persistence } = await showContracts();
    const file = await world.onDisk();
    const markdown = exported(world);
    const name = (await row()).getAttribute('aria-label');

    expect(file).not.toContain('contentType');
    expect(markdown).toContain('GET /x'); // Control: the contract is in the export
    expect(markdown).not.toContain(SAMPLE);

    await openEditor(user);
    expectEmptyWithSample();
    expect(samples()).toEqual([field()]);

    await user.click(field());
    await user.tab();
    expect(document.activeElement).not.toBe(field());
    expect(store.getState().canUndo).toBe(false);
    await saveNow(persistence);
    expect(await world.onDisk()).toBe(file);
    expect(exported(world)).toBe(markdown);
    await user.click(screen.getByRole('button', { name: 'Back to list' }));
    expect((await row()).getAttribute('aria-label')).toBe(name);
  });

  it('a typed and erased type leaves the file, and the sample is visible again', async () => {
    const user = userEvent.setup();
    const { world, persistence } = await showContracts();

    await openEditor(user);
    await user.type(field(), 'text/plain');
    await saveNow(persistence);
    const typed = await inFile(world);

    expect(typed).toMatchObject({ contentType: 'text/plain' }); // Control: a typed value does reach the file

    await user.clear(field());
    expectEmptyWithSample();
    await saveNow(persistence);
    const cleared = await inFile(world);

    expect(Object.keys(cleared)).not.toContain('contentType');
  });
});
