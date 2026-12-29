// @vitest-environment jsdom
// SSD-968 (tester), S-5: the panel of a file of another schema says what to do and never shows the id. The texts are
// those of the requirement (`ssd968-texts.ts`).
import { cleanup, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContractsBlock } from '../../../src/common/types/editor/store';
import type { Translate } from '../../../src/common/types/features/contracts/translate';
import { BlockedPanel } from '../../../src/features/contracts/blocked-panel';
import { ensureContractsNamespace, i18n, initI18n, setLanguage } from '../../../src/i18n';
import { LANGS, say } from './ssd968-texts';

beforeAll(async () => {
  await initI18n('en');
  await ensureContractsNamespace();
});
afterEach(cleanup);
afterAll(async () => {
  await setLanguage('en');
});

const PATH = '/p/schemas/b.contracts.json';
const block = { code: 'foreign', path: PATH, ownerId: 'sch_a' } as ContractsBlock;

describe.each(LANGS)('the panel, %s', (lang) => {
  it.each([
    ['its name is «Заказы»', 'Заказы', 'contracts:blocked.foreign.text'],
    ['its name is empty', '', 'contracts:blocked.foreign.textNoOwner'],
    ['its name is spaces', ' \n ', 'contracts:blocked.foreign.textNoOwner'],
    ['it has left the list of the window', undefined, 'contracts:blocked.foreign.textNoOwner'],
  ] as const)('%s', async (_, owner, key) => {
    await setLanguage(lang);
    const t = ((k: string, options?: Record<string, unknown>) =>
      i18n.t(k, { ns: 'contracts', ...options } as never)) as unknown as Translate;

    render(
      <BlockedPanel
        block={block}
        schemaName="Billing"
        ownerName={owner}
        retrying={false}
        startFailed={false}
        t={t}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        onExit={vi.fn()}
      />,
    );
    const text = screen.getByTestId('contracts-block-text');

    expect(text.querySelector('p')?.textContent).toBe(
      say(key, lang, { path: PATH, owner: owner ?? '' }),
    );
    expect(text.querySelector('code')?.textContent).toBe(PATH);
    expect(document.body.textContent).not.toContain('sch_a');
    // "Start over" and the way back to the schema; nothing to retry
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: i18n.t('contracts:blocked.retry') })).toBeNull();
  });
});
