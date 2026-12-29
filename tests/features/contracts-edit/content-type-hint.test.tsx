// SSD-873 (тестер): образец в пустом «Типе содержимого» запроса HTTP не становится значением. Сценарий S-8 тикета;
// ожидания из FR-4 и AC-5, не из кода. Экран стоит над настоящей сессией проекта с хранилищем в памяти.
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import { createContractsMarkdown } from '../../../src/export/contracts';
import { exportSchemaMarkdown } from '../../../src/export/markdown';
import { ContractsScreen } from '../../../src/features/contracts';
import { frame, rowButton } from '../../../src/features/contracts/test-support';
import { contractsMarkdownLabels } from '../../../src/features/export/contracts-labels';
import { ensureContractsNamespace, initI18n } from '../../../src/i18n';
import { docOf, http, world, type World } from '../../editor/session-contracts/support';

beforeAll(async () => {
  initI18n('en');
  await ensureContractsNamespace();
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

const SAMPLE = 'application/json';
const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Content type' });
const row = async () => rowButton((await screen.findAllByTestId('contract-row'))[0]!);
const samples = () => [...document.querySelectorAll('[placeholder]')];
const exported = (w: World) => {
  const { schema, contracts } = w.open().store.getState();

  return exportSchemaMarkdown(
    schema,
    { nodes: 'N', edges: 'E', notes: 'Z', schemas: 'S', fields: {} },
    {
      doc: (contracts as { doc: ContractsFile }).doc,
      renderer: createContractsMarkdown(contractsMarkdownLabels()),
    },
  );
};

const inFile = async (w: World) =>
  (JSON.parse(await w.onDisk()) as { edges: Record<string, object[]> }).edges['e1']![0]!;

describe('S-8 образец в пустом «Типе содержимого»', () => {
  it('виден, пока поле пустое, и не попадает ни в файл, ни в экспорт, ни в историю', async () => {
    const user = userEvent.setup();
    const w = await world({
      c: ({ alpha }) => docOf(alpha, { e1: [http('c1', { title: 'T' })], e2: [] }),
      index: { e1: 1 },
    });

    await act(async () => {
      await w.open().contracts.enter();
    });
    const { store, persistence } = w.open();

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
    const file = await w.onDisk();
    const markdown = exported(w);
    const name = (await row()).getAttribute('aria-label');

    expect(file).not.toContain('contentType');
    expect(markdown).toContain('GET /x'); // контроль: контракт в экспорте есть
    expect(markdown).not.toContain(SAMPLE);

    await user.click(await row());
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(field().value).toBe('');
    expect(field().getAttribute('placeholder')).toBe(SAMPLE);
    expect(samples()).toEqual([field()]);

    await user.click(field());
    await user.tab();
    expect(document.activeElement).not.toBe(field());
    expect(store.getState().canUndo).toBe(false);
    await act(async () => void (await persistence.save()));
    expect(await w.onDisk()).toBe(file);
    expect(exported(w)).toBe(markdown);
    await user.click(screen.getByRole('button', { name: 'Back to list' }));
    expect((await row()).getAttribute('aria-label')).toBe(name);

    await user.click(await row());
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await user.type(field(), 'text/plain');
    await act(async () => void (await persistence.save()));
    expect(await inFile(w)).toMatchObject({ contentType: 'text/plain' }); // контроль: запись доходит до файла
    await user.clear(field());
    expect(field().value).toBe('');
    expect(field().getAttribute('placeholder')).toBe(SAMPLE);
    await act(async () => void (await persistence.save()));
    expect(Object.keys(await inFile(w))).not.toContain('contentType');
  });
});
