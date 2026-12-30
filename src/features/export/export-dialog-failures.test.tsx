import { cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '@/canvas/testing/fixtures';
import type { SheetRenderer } from '@/common/types/features/export/export-files';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { initI18n } from '@/i18n';
import { resetExport, setup } from './testing/opened-dialog';
import { namespaceFailure, sheetModule } from './testing/flaky-chunks';

vi.mock('@/i18n', async (original) =>
  (await import('./testing/flaky-chunks')).failingI18n(await original()),
);

vi.mock('./sheet-image', async () => (await import('./testing/flaky-chunks')).countedSheet());

beforeEach(resetExport);

afterEach(cleanup);

describe('ExportDialog when a part of the app does not load', () => {
  const withContract = async () => ({
    ok: true as const,
    value: {
      formatVersion: 1 as const,
      schemaId: 'x',
      edges: {
        [sampleSchema().edges[0]?.id ?? '']: [{ id: 'c1', form: 'generic' as const, title: 'T' }],
      },
    },
  });
  const unreadable = async () => ({
    ok: false as const,
    error: { code: 'corrupt' as const, path: '/p/x.contracts.json' },
  });

  const TEXT = {
    en: 'Export failed. Part of the app needed to write the contracts did not load. No files were written. Try again; if it keeps failing, close the app and open it again.',
    ru: 'Не удалось выполнить экспорт. Не загрузилась часть приложения, нужная для записи контрактов. Файлы не записаны. Попробуйте ещё раз; если не получится, закройте приложение и откройте его снова.',
    uk: 'Не вдалося виконати експорт. Не завантажилася частина застосунку, потрібна для запису контрактів. Файли не записано. Спробуйте ще раз; якщо не вийде, закрийте застосунок і відкрийте його знову.',
  } as const;

  it.each(['en', 'ru', 'uk'] as const)(
    'a strings chunk that fails while rendering says so in %s, writes nothing, and a retry succeeds',
    async (language) => {
      await initI18n(language);
      namespaceFailure.on = true;
      const { storage, user, dir, onClose } = await setup({ readContracts: withContract });

      await user.click(screen.getByTestId('export-run'));
      expect((await screen.findByTestId('export-error')).textContent).toBe(TEXT[language]);
      expect(await storage.exists(dir)).toBe(false);
      expect(onClose).not.toHaveBeenCalled();

      namespaceFailure.on = false;
      await user.click(screen.getByTestId('export-run'));
      await screen.findByTestId('export-success');
      expect(screen.queryByTestId('export-error')).toBeNull();
    },
  );

  it('a strings chunk that fails while wording a read failure gives the same text', async () => {
    namespaceFailure.on = true;
    const { storage, user, dir } = await setup({ readContracts: unreadable });

    await user.click(screen.getByTestId('export-run'));
    expect((await screen.findByTestId('export-error')).textContent).toBe(TEXT.en);
    expect(await storage.exists(dir)).toBe(false);
  });

  it('a drawing failure names its file, not the chunk that did not load', async () => {
    namespaceFailure.on = true;
    const renderer: SheetRenderer = {
      png: async () => {
        throw new Error('boom');
      },
      svg: async () => '',
    };
    const { user, dir } = await setup({ renderer });

    await user.click(screen.getByTestId('export-format-png'));
    await user.click(screen.getByTestId('export-run'));
    expect((await screen.findByTestId('export-error')).textContent).toBe(
      `Export failed. ${dir}/overview.png`,
    );
  });
});

// The read itself throws (its chunk did not come) and the strings chunk fails too: the refusal stays the same
describe('the read of the contracts throws: with and without the strings chunk', () => {
  const throwing = async (): Promise<never> => {
    throw new Error('storage chunk');
  };

  it('failure + loadFailed, nothing written, the dialog stays open', async () => {
    namespaceFailure.on = true;
    const { storage, user, dir, onClose } = await setup({ readContracts: throwing });

    await user.click(screen.getByTestId('export-run'));
    expect((await screen.findByTestId('export-error')).textContent).toBe(
      'Export failed. Part of the app needed to write the contracts did not load. No files were written. Try again; if it keeps failing, close the app and open it again.',
    );
    expect(await storage.exists(dir)).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('control: the read throws, the strings load, not the load text', async () => {
    const { user } = await setup({ readContracts: throwing });

    await user.click(screen.getByTestId('export-run'));
    const text = (await screen.findByTestId('export-error')).textContent ?? '';

    expect(text.startsWith('Export failed. ')).toBe(true);
    expect(text).not.toContain('did not load');
  });
});

describe('ExportDialog and the drawing code', () => {
  it('does not load it to open the dialog or to export Markdown', async () => {
    const { user } = await setup({ renderer: null });

    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    expect(sheetModule.loads).toBe(0);
  });

  it('a failed load is the drawing error and writes nothing; the next export loads it again', async () => {
    sheetModule.fail = true;
    const { storage, user, dir } = await setup({ renderer: null });

    await user.click(screen.getByTestId('export-format-svg'));
    await user.click(screen.getByTestId('export-run'));
    expect((await screen.findByTestId('export-error')).textContent).toBe(
      `Export failed. ${dir}/overview.svg`,
    );
    expect(await storage.exists(dir)).toBe(false);

    sheetModule.fail = false;
    await user.click(screen.getByTestId('export-run'));
    await screen.findByTestId('export-result');
    expect(screen.queryByTestId('export-error')).toBeNull();
    expect(await storage.readText(`${dir}/overview.svg`)).toBe('<svg>lazy</svg>');
  });
});

describe('ExportDialog and a schema file with a reserved word', () => {
  it.each(['markdown', 'png', 'svg'] as const)(
    'says which word to replace and writes nothing, %s',
    async (format) => {
      const { storage, project, user, dir } = await setup();
      const path = storage.join(project.dir, project.manifest.schemas[1]!.file);
      const file = JSON.parse(await storage.readText(path)) as SchemaFile;
      const nodes = [{ id: 'prototype', type: 'client', name: 'A' }];

      await storage.writeText(path, JSON.stringify({ ...file, nodes, edges: [] }));
      await user.click(screen.getByRole('radio', { name: 'Whole project' }));
      await user.click(screen.getByTestId(`export-format-${format}`));
      await user.click(screen.getByTestId('export-run'));
      expect((await screen.findByTestId('export-error')).textContent).toBe(
        `Export failed. The “Nodes” section has the id “prototype”, which is a reserved word. Replace it throughout the file and open the diagram again. Path: ${path}`,
      );
      expect(await storage.exists(dir)).toBe(false);
    },
  );
});

describe('ExportDialog and a schema file that holds another diagram', () => {
  it.each(['markdown', 'svg'] as const)(
    'says whose it is and writes nothing, %s',
    async (format) => {
      const { storage, project, user, dir } = await setup();
      const [first, second] = project.manifest.schemas;
      const path = storage.join(project.dir, second!.file);

      await storage.writeText(path, await storage.readText(storage.join(project.dir, first!.file)));
      await user.click(screen.getByRole('radio', { name: 'Whole project' }));
      await user.click(screen.getByTestId(`export-format-${format}`));
      await user.click(screen.getByTestId('export-run'));
      expect((await screen.findByTestId('export-error')).textContent).toBe(
        `Export failed. The file ${path} holds another diagram, “${first!.name}”. The diagram files seem to have been moved or copied outside the app. Do not delete this file: put the files back in place, for example from git, and try again.`,
      );
      expect(await storage.exists(dir)).toBe(false);
    },
  );
});
