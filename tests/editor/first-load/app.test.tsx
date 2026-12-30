// SSD-868 (tester), S-3 and what the user sees around it: the application itself in jsdom. The answer of the first read
// of X is kept while the user already works with the list on the left.
import { act, cleanup, configure, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import { stubSheetDom } from '@/canvas/fixtures-dom';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorProvider } from '@/editor';
import {
  DEFAULT_PROJECTS_ROOT,
  SETTINGS_DIR,
  SETTINGS_PATH,
  makePlatform,
} from '@/features/app-context/test-support';
import { i18n } from '@/i18n';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { putProject } from '@tests/editor/reopen/support';
import { LateDisk, CONTRACTS_PATH_X, CONTRACTS_PATH_Y, calm, folder } from './support';

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });

const probe: { store: EditorStore | null } = { store: null };

vi.mock('@/editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/editor')>();

  return {
    ...original,
    EditorProvider: (props: Parameters<typeof EditorProvider>[0]) => {
      probe.store = props.store;

      return original.EditorProvider(props);
    },
  };
});

beforeAll(() => stubSheetDom());
afterAll(() => {
  vi.unstubAllGlobals();
});
beforeEach(() => {
  probe.store = null;
});
afterEach(() => cleanup());

const DIR = `${DEFAULT_PROJECTS_ROOT}/p`;

function settle() {
  return act(() => calm());
}

function row(name: string) {
  return screen
    .getAllByTestId('schema-item')
    .find((element) => element.textContent!.includes(name))!;
}

/** What the user sees in the three places the ticket names. */
function seen() {
  return {
    opening: screen.queryByText(i18n.t('editor.screen.loading')) !== null,
    sheet: screen.queryByTestId('title-block') !== null,
    marked: screen
      .queryAllByTestId('schema-item')
      .filter((element) => element.dataset.active === 'true')
      .map((element) => element.textContent),
    notice: screen.queryByRole('alert')?.textContent ?? null,
  };
}

const waiting = { opening: true, sheet: false, marked: [], notice: null };

function click(element: HTMLElement) {
  return userEvent.click(element);
}

async function choose(name: string) {
  await click(within(row(name)).getByRole('button', { name }));
  await screen.findByTestId('title-block');
}

async function remove(name: string) {
  await click(within(row(name)).getByRole('button', { name: i18n.t('editor.left.deleteDiagram') }));
  const dialog = await screen.findByRole('dialog');

  await click(within(dialog).getByRole('button', { name: i18n.t('common.delete') }));
  await settle();
}

/** The project is open on the screen, X is being read (twice in StrictMode). */
async function openedProject(strict = false) {
  const disk = new LateDisk();

  await disk.inner.mkdir(SETTINGS_DIR);
  await saveSettings(disk.inner, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    autosave: true,
    language: 'en',
  });
  await putProject(disk.inner, DIR);
  const reads = [disk.late('/x.json'), ...(strict ? [disk.late('/x.json')] : [])];
  const app = <App platform={async () => makePlatform(disk)} />;

  render(strict ? <StrictMode>{app}</StrictMode> : app);
  await click(await screen.findByTestId('project-row'));
  await settle();
  expect(reads.map((held) => held.reached())).toEqual(reads.map(() => true));
  expect(seen()).toEqual(waiting);
  const end = (how: 'release' | 'fail') =>
    act(async () => {
      for (const read of reads) {
        read[how]();
      }

      await calm();
    });

  return { files: folder(disk.inner, DIR), end };
}

describe('S-3 the user sees the schema they chose, not the first one', () => {
  it.each([
    ['X has been read', false, 'release'],
    ['X could not be read', false, 'fail'],
    ['X has been read twice, StrictMode', true, 'release'],
  ] as const)('%s', async (_what, strict, how) => {
    const { files, end } = await openedProject(strict);

    await choose(CONTRACTS_PATH_Y.name);
    act(() => {
      const done = probe.store!.getState().dispatch({
        type: 'addNode',
        args: { id: 'n_N', type: 'service', name: 'N', position: { x: 900, y: 0 } },
      } as EditorCommand);

      expect(done).toMatchObject({ ok: true });
    });

    await end(how);

    expect(seen()).toEqual({
      opening: false,
      sheet: true,
      marked: [CONTRACTS_PATH_Y.name],
      notice: null,
    });
    const nodes = screen.getAllByTestId('canvas-node').map((element) => element.textContent);

    for (const name of ['Of s_y', 'Billing', 'N']) {
      expect(
        nodes.filter((node) => node!.includes(name)),
        name,
      ).toHaveLength(1);
    }

    expect(nodes.filter((node) => node!.includes('Of s_x'))).toEqual([]);
    // the way back writes the edit into the file of Y
    await click(screen.getByRole('button', { name: new RegExp(i18n.t('common.backToProjects')) }));
    await screen.findByTestId('project-row');
    await settle();
    expect(await files.nodes(CONTRACTS_PATH_Y.file)).toEqual(['Of s_y', 'Billing', 'N']);
    expect(await files.nodes(CONTRACTS_PATH_X.file)).toEqual(['Of s_x', 'Billing']);
  });
});

it('S-15 on the screen: every schema is deleted while X is still being read', async () => {
  const { end } = await openedProject();

  await choose(CONTRACTS_PATH_Y.name);
  await remove(CONTRACTS_PATH_Y.name);
  await remove(CONTRACTS_PATH_X.name);
  const empty = () => screen.queryByText(i18n.t('editor.screen.emptyTitle')) !== null;
  const nothing = { opening: false, sheet: false, marked: [], notice: null };

  expect({ ...seen(), empty: empty() }).toEqual({ ...nothing, empty: true });
  await end('release');
  expect({ ...seen(), empty: empty() }).toEqual({ ...nothing, empty: true });
});

it('S-13 on the screen: X is deleted while it is being read, Y opens, the late failure is not told', async () => {
  const { end } = await openedProject();

  await remove(CONTRACTS_PATH_X.name);
  const open = { opening: false, sheet: true, marked: [CONTRACTS_PATH_Y.name], notice: null };

  expect(seen()).toEqual(open);
  await end('fail');
  expect(seen()).toEqual(open);
});

it('S-14 on the screen: nothing was done and X could not be read, a click on it reads it again', async () => {
  const { end } = await openedProject();

  await end('fail');
  expect(seen()).toMatchObject({ opening: false, sheet: false, marked: [] });
  expect(seen().notice).toContain('“X”');
  await choose(CONTRACTS_PATH_X.name);
  expect(seen()).toEqual({
    opening: false,
    sheet: true,
    marked: [CONTRACTS_PATH_X.name],
    notice: null,
  });
});
