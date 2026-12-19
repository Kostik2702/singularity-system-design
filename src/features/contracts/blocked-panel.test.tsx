import { render, screen } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContractsBlock, CorruptReason } from '../../editor';
import { ensureContractsNamespace, i18n, initI18n, setLanguage } from '../../i18n';
import { BlockedPanel } from './blocked-panel';
import type { T } from './use-t';

const RAW = 'Unexpected token } in JSON at position 41';

beforeAll(async () => {
  await initI18n('en');
  await ensureContractsNamespace();
});
afterAll(() => setLanguage('en'));

const show = (reason: CorruptReason | undefined, detail?: string) => {
  const block = {
    code: 'corrupt',
    path: 'schemas/a.contracts.json',
    reason,
    detail,
  } as ContractsBlock;
  const t = ((key: string, options?: Record<string, unknown>) =>
    i18n.t(key, { ns: 'contracts', ...options } as never)) as unknown as T;
  const { container } = render(
    <BlockedPanel
      block={block}
      schemaName="A"
      ownerName={undefined}
      retrying={false}
      startFailed={false}
      t={t}
      onRetry={vi.fn()}
      onStartOver={vi.fn()}
      onExit={vi.fn()}
    />,
  );
  return container.textContent ?? '';
};

describe.each([
  [
    'en',
    'invalid JSON on line 41',
    'the file does not look like a contracts file (formatVersion)',
    'the file does not look like a contracts file.',
  ],
  [
    'ru',
    'неверный JSON в строке 41',
    'содержимое не похоже на файл контрактов (formatVersion)',
    'содержимое не похоже на файл контрактов.',
  ],
  [
    'uk',
    'неправильний JSON у рядку 41',
    'вміст не схожий на файл контрактів (formatVersion)',
    'вміст не схожий на файл контрактів.',
  ],
] as const)('BlockedPanel corrupt in %s', (lang, json, shape, root) => {
  beforeAll(async () => {
    await setLanguage(lang);
    await ensureContractsNamespace();
  });

  it('invalid JSON shows the translated line', () => {
    expect(show({ kind: 'json', line: 41 })).toContain(`a.contracts.json: ${json}.`);
  });

  it('a wrong shape shows the translated place', () => {
    expect(show({ kind: 'shape', at: 'formatVersion' })).toContain(`a.contracts.json: ${shape}.`);
  });

  it('a wrong shape at the root has no brackets and no mark', () => {
    const text = show({ kind: 'shape', at: '' });
    expect(text).toContain(`a.contracts.json: ${root}`);
    expect(text).not.toMatch(/[()$]/);
  });

  it('an unknown reason and a raw engine text show no reason at all', () => {
    const unknown = { kind: 'future' } as unknown as CorruptReason;
    for (const [reason, detail] of [
      [unknown, undefined],
      [undefined, RAW],
      [undefined, undefined],
    ] as const) {
      const text = show(reason, detail);
      expect(text).not.toContain(RAW);
      expect(text).not.toMatch(/future|undefined|NaN/);
      expect(text).not.toContain(': .');
      screen.getAllByRole('heading');
    }
  });
});
