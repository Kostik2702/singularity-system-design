import { cleanup, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContractsBlock, ContractsCorruptReason } from '@/common/types/editor/store';
import type { Translate } from '@/common/types/features/contracts/translate';
import { ensureContractsNamespace, i18n, initI18n, setLanguage } from '@/i18n';
import { BlockedPanel } from './blocked-panel';

const RAW = 'Unexpected token } in JSON at position 41';

beforeAll(async () => {
  await initI18n('en');
  await ensureContractsNamespace();
});

afterAll(() => setLanguage('en'));
afterEach(cleanup);

function show(reason: ContractsCorruptReason | undefined, detail?: string) {
  const block = {
    code: 'corrupt',
    path: 'schemas/a.contracts.json',
    reason,
    detail,
  } as ContractsBlock;
  const t = ((key: string, options?: Record<string, unknown>) =>
    i18n.t(key, { ns: 'contracts', ...options } as never)) as unknown as Translate;
  const { container } = render(
    <BlockedPanel
      block={block}
      schemaName="A"
      ownerName={undefined}
      isTrying={false}
      hasStartFailed={false}
      t={t}
      onRetry={vi.fn()}
      onStartOver={vi.fn()}
      onExit={vi.fn()}
    />,
  );

  return container.textContent ?? '';
}

describe.each([
  [
    'en',
    {
      json: 'invalid JSON on line 41',
      shape: 'the file does not look like a contracts file (formatVersion)',
      root: 'the file does not look like a contracts file.',
    },
  ],
  [
    'ru',
    {
      json: 'неверный JSON в строке 41',
      shape: 'содержимое не похоже на файл контрактов (formatVersion)',
      root: 'содержимое не похоже на файл контрактов.',
    },
  ],
  [
    'uk',
    {
      json: 'неправильний JSON у рядку 41',
      shape: 'вміст не схожий на файл контрактів (formatVersion)',
      root: 'вміст не схожий на файл контрактів.',
    },
  ],
] as const)('BlockedPanel corrupt in %s', (language, { json, shape, root }) => {
  beforeAll(async () => {
    await setLanguage(language);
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
    const unknown = { kind: 'future' } as unknown as ContractsCorruptReason;

    for (const [reason, detail] of [
      [unknown, undefined],
      [undefined, RAW],
      [undefined, undefined],
    ] as const) {
      const text = show(reason, detail);

      expect(text).not.toContain(RAW);
      expect(text).not.toMatch(/future|undefined|NaN/);
      expect(text).not.toContain(': .');
      expect(screen.getAllByRole('heading')).toHaveLength(1);
      cleanup();
    }
  });
});

const PATH = 'schemas/orders.contracts.json';

function showConflict(block: ContractsBlock, { isNamed = true } = {}) {
  const t = ((key: string, options?: Record<string, unknown>) =>
    i18n.t(key, { ns: 'contracts', ...options } as never)) as unknown as Translate;

  render(
    <BlockedPanel
      block={block}
      schemaName="Orders"
      ownerName={isNamed ? 'Billing' : undefined}
      isTrying={false}
      hasStartFailed={false}
      t={t}
      onRetry={vi.fn()}
      onStartOver={vi.fn()}
      onExit={vi.fn()}
    />,
  );

  return {
    title: screen.getByRole('heading').textContent,
    text: screen.getByTestId('contracts-block-text').querySelector('p')?.textContent,
    buttons: screen.getAllByRole('button').map((button) => button.textContent),
  };
}

const SHARED = {
  code: 'conflict',
  path: PATH,
  ownerId: 'sch_b',
  clash: 'contracts',
  ownerFile: 'schemas/orders.json',
} as const;
const PLAIN = { code: 'conflict', path: PATH, ownerId: 'sch_b' } as const;

describe.each([
  [
    'en',
    {
      title: 'Two diagrams share one contracts file',
      text: `This diagram's contracts must be in ${PATH}, but that is also the contracts file of the diagram “Billing” (orders.json). Two diagrams cannot share one contracts file, so the contracts of both are closed. Rename the file of one of the diagrams by hand — the file and its entry in project.json — and open the project again.`,
    },
    {
      title: 'The contracts file path is taken by another diagram',
      text: `This diagram's contracts must be in ${PATH}, but that is the file of the diagram “Billing”. Rename the file of one of the diagrams by hand — the file and its entry in project.json — and open the project again.`,
    },
  ],
  [
    'ru',
    {
      title: 'Файл контрактов общий у двух схем',
      text: `Контракты этой схемы должны лежать в ${PATH}, но это же файл контрактов схемы «Billing» (orders.json). Две схемы не могут делить один файл контрактов, поэтому контракты обеих закрыты. Переименуйте файл одной из схем вручную — сам файл и его запись в project.json — и откройте проект снова.`,
    },
    {
      title: 'Путь файла контрактов занят другой схемой',
      text: `Контракты этой схемы должны лежать в ${PATH}, но это файл схемы «Billing». Переименуйте файл одной из схем вручную — сам файл и его запись в project.json — и откройте проект снова.`,
    },
  ],
  [
    'uk',
    {
      title: 'Файл контрактів спільний у двох схем',
      text: `Контракти цієї схеми мають лежати в ${PATH}, але це також файл контрактів схеми «Billing» (orders.json). Дві схеми не можуть ділити один файл контрактів, тому контракти обох закрито. Перейменуйте файл однієї зі схем вручну — сам файл і його запис у project.json — і відкрийте проєкт знову.`,
    },
    {
      title: 'Шлях файлу контрактів зайнятий іншою схемою',
      text: `Контракти цієї схеми мають лежати в ${PATH}, але це файл схеми «Billing». Перейменуйте файл однієї зі схем вручну — сам файл і його запис у project.json — і відкрийте проєкт знову.`,
    },
  ],
] as const)('BlockedPanel conflict in %s', (language, shared, plain) => {
  beforeAll(async () => {
    await setLanguage(language);
    await ensureContractsNamespace();
  });

  it('a shared contracts file has its own title and text, with the file of the twin', () => {
    const shown = showConflict(SHARED);

    expect(shown.title).toBe(shared.title);
    expect(shown.text).toBe(shared.text);
  });

  it('the path is in monospace and the file is the name without the folder', () => {
    showConflict(SHARED);
    const code = screen.getByTestId('contracts-block-text').querySelector('code');

    expect(code?.textContent).toBe(PATH);
    expect(screen.getByTestId('contracts-block-text').textContent).not.toContain(
      'schemas/orders.json',
    );
  });

  it('an ordinary conflict keeps the old title and text', () => {
    const shown = showConflict(PLAIN);

    expect(shown.title).toBe(plain.title);
    expect(shown.text).toBe(plain.text);
  });

  it('a clash without the file of the twin falls back to the old text (never invented)', () => {
    const shown = showConflict({ ...PLAIN, clash: 'contracts' });

    expect(shown.title).toBe(plain.title);
    expect(shown.text).toBe(plain.text);
  });

  it('the buttons are the same in both texts: one, back to the schema', () => {
    expect(showConflict(SHARED).buttons).toHaveLength(1);
    cleanup();
    expect(showConflict(PLAIN).buttons).toHaveLength(1);
  });

  it('without the name of the owner the id stands in the text', () => {
    expect(showConflict(SHARED, { isNamed: false }).text).toContain('sch_b');
  });
});

describe('the failure line of "Start over"', () => {
  const panel = (startRefusal?: { code: 'manifest_unreadable'; reason: 'io'; path: string }) => {
    const t = ((key: string, options?: Record<string, unknown>) =>
      i18n.t(key, { ns: 'contracts', ...options } as never)) as unknown as Translate;
    const block = { code: 'corrupt', path: 'schemas/a.contracts.json' } as ContractsBlock;

    return render(
      <BlockedPanel
        block={block}
        schemaName="A"
        ownerName={undefined}
        isTrying={false}
        hasStartFailed
        startRefusal={startRefusal}
        t={t}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        onExit={vi.fn()}
      />,
    ).container.textContent;
  };

  it('a project.json refusal: the reason text with the path, without "Could not start over"', async () => {
    await setLanguage('en');
    const text = panel({ code: 'manifest_unreadable', reason: 'io', path: 'p/project.json' });

    expect(text).toContain(
      'project.json could not be read, so it was not overwritten. Your changes are still open in the app. Check that the file is in place and readable, then save again. File: p/project.json',
    );
    expect(text).not.toContain('Could not start over');
  });

  it('without a project.json refusal: the former phrase with the path of the contracts file', async () => {
    await setLanguage('en');
    expect(panel()).toContain(
      'Could not start over: check that the folder is writable. File: schemas/a.contracts.json. The contracts file has not been changed.',
    );
  });
});

describe('a read refusal in "Start over"', () => {
  it.each([
    [true, 'the file is in place and readable'],
    [false, 'check that the folder is writable'],
  ])('reading=%s', async (isReading, words) => {
    await setLanguage('en');
    const t = ((key: string, options?: Record<string, unknown>) =>
      i18n.t(key, { ns: 'contracts', ...options } as never)) as unknown as Translate;
    const block = { code: 'corrupt', path: 'schemas/a.contracts.json' } as ContractsBlock;
    const { container } = render(
      <BlockedPanel
        block={block}
        schemaName="A"
        ownerName={undefined}
        isTrying={false}
        hasStartFailed
        startRefusal={isReading ? { code: 'io', path: 'schemas/a.json', isReading } : null}
        t={t}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        onExit={vi.fn()}
      />,
    );

    expect(container.textContent).toContain(words);

    if (isReading) {
      expect(container.textContent).not.toContain('writable');
    }
  });
});

describe('the panel of a file of another schema', () => {
  const block = { code: 'foreign', path: PATH, ownerId: 'sch_a' } as ContractsBlock;
  const foreign = (ownerName: string | undefined) => {
    const t = ((key: string, options?: Record<string, unknown>) =>
      i18n.t(key, { ns: 'contracts', ...options } as never)) as unknown as Translate;

    render(
      <BlockedPanel
        block={block}
        schemaName="Billing"
        ownerName={ownerName}
        isTrying={false}
        hasStartFailed={false}
        t={t}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        onExit={vi.fn()}
      />,
    );

    return screen.getByTestId('contracts-block-text').textContent ?? '';
  };

  it('names the owner and says what to do', async () => {
    await setLanguage('en');
    expect(foreign('Orders')).toContain(
      `${PATH} was written for the diagram “Orders”. The diagram files seem to have been swapped by hand. Put the files back in place, for example from git, and open the contracts again.`,
    );
  });

  it.each([undefined, '', '   '])('the owner named %j: no name and no id', async (name) => {
    await setLanguage('en');
    const text = foreign(name);

    expect(text).toContain(`${PATH} was written for another diagram.`);
    expect(text).not.toContain('sch_a');
    expect(text).not.toContain('“');
  });
});
