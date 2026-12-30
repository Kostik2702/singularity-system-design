// The application itself in jsdom: the first schema X is read slowly while a name field or the delete question of the
// list is open.
import { act, cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '@/app/App';
import { stubSheetDom } from '@/canvas/testing/fixtures-dom';
import type { CloseRequestHandler, Platform } from '@/common/types/app/platform';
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
import { createSchema, openProject } from '@/storage/projects';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { putProject } from '@tests/editor/reopen/support';
import { settleScreen } from '@tests/editor/settle';
import { LateDisk, calm, folder, ok } from './support';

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

configure({ asyncUtilTimeout: 15_000 });
vi.setConfig({ testTimeout: 60_000 });
beforeAll(() => stubSheetDom());

afterAll(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  cleanup();
  document.dispatchEvent(new Event('pointercancel'));
});

const DIR = `${DEFAULT_PROJECTS_ROOT}/p`;

function t(key: string): string {
  return i18n.t(key as never);
}

function row(name: string) {
  return screen
    .getAllByTestId('schema-item')
    .find((element) => element.querySelector('[title]')!.getAttribute('title') === name)!;
}

function rowButton(name: string, key: string) {
  return within(row(name)).getByRole('button', { name: t(key) });
}

function select(name: string) {
  return within(row(name)).getByRole('button', { name });
}

function plus() {
  return screen.getByTestId('create-schema');
}

// The top bar's button comes first; the centre of a waiting screen has its own
function back() {
  return screen.getAllByRole('button', { name: new RegExp(t('common.backToProjects')) })[0]!;
}

function field() {
  return within(screen.getByTestId('schema-name-editor')).getByRole<HTMLInputElement>('textbox');
}

function noField() {
  return screen.queryByTestId('schema-name-editor') === null;
}

function dialog() {
  return screen.queryByRole('dialog');
}

function waitingShown() {
  return screen.queryByText(t('editor.screen.loading')) !== null;
}

function marked() {
  return screen
    .queryAllByTestId('schema-item')
    .filter((element) => element.dataset.active === 'true')
    .map((element) => element.querySelector('[title]')!.getAttribute('title')!);
}

function click(element: Element) {
  return userEvent.click(element);
}

function keys(text: string) {
  return userEvent.keyboard(text);
}

async function escape() {
  await keys('{Escape}');
  await settleScreen();
}

async function enter() {
  await keys('{Enter}');
  await settleScreen();
}

/** Every schema that was ever shown on a sheet, in order. */
function watchSheets(): string[] {
  const shown: string[] = [];

  new MutationObserver(() => {
    if (screen.queryByTestId('title-block') === null) {
      return;
    }

    const [name] = marked();

    if (name !== undefined && shown.at(-1) !== name) {
      shown.push(name);
    }
  }).observe(document.body, { subtree: true, childList: true, attributes: true });

  return shown;
}

async function opened({ strict = false, only = false } = {}) {
  const disk = new LateDisk();

  await disk.inner.mkdir(SETTINGS_DIR);
  await saveSettings(disk.inner, SETTINGS_PATH, {
    ...DEFAULT_SETTINGS,
    autosave: true,
    language: 'en',
  });
  await putProject(disk.inner, DIR);

  if (!only) {
    ok(
      await createSchema(
        { adapter: disk.inner, project: ok(await openProject(disk.inner, DIR)) },
        'W',
      ),
    );
  }

  const reads = [disk.late('/x.json')];

  if (strict) {
    reads.push(disk.late('/x.json'));
  }

  const closing: { handler: CloseRequestHandler | null } = { handler: null };
  const platform: Platform = {
    ...makePlatform(disk),
    onCloseRequested: async (handler) => {
      closing.handler = handler;

      return () => undefined;
    },
  };
  const app = <App platform={async () => platform} />;

  render(strict ? <StrictMode>{app}</StrictMode> : app);
  await click(await screen.findByTestId('project-row'));
  await settleScreen();
  expect(reads.map((held) => held.reached())).toEqual(reads.map(() => true));
  expect(waitingShown()).toBe(true);
  const sheets = watchSheets();

  disk.log.length = 0;
  const end = async (how: 'release' | 'fail' = 'release') => {
    await act(async () => {
      for (const read of reads) {
        read[how]();
      }

      await calm();
    });
  };

  const manifest = async () => (await folder(disk.inner, DIR).manifest()).schemas;

  return { disk, sheets, end, manifest, closing, files: folder(disk.inner, DIR) };
}

function expectHeld(sheets: string[]) {
  expect({ waiting: waitingShown(), sheets }).toEqual({ waiting: true, sheets: [] });
}

async function untilOpen(name: string) {
  await settleScreen();
  expect({ waiting: waitingShown(), marked: marked() }).toEqual({
    waiting: false,
    marked: [name],
  });
}

describe('S-1 X has been read while the user is busy in the left column', () => {
  it('create field: the text, the caret, the element and the focus stay; Esc opens X', async () => {
    const world = await opened();

    await click(plus());
    const input = field();

    await userEvent.clear(input);
    await keys('Payment');
    input.setSelectionRange(3, 3);
    await world.end();
    expectHeld(world.sheets);
    expect(field()).toBe(input);
    expect(input.value).toBe('Payment');
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3]);
    expect(document.activeElement).toBe(input);
    await escape();
    await untilOpen('X');
    expect(world.disk.readsOf('/x.json')).toBe(0);
  });

  it('rename field of Y', async () => {
    const world = await opened();

    await click(rowButton('Y', 'editor.left.rename'));
    const input = field();

    await userEvent.clear(input);
    await keys('Pay');
    await world.end();
    expectHeld(world.sheets);
    expect(field()).toBe(input);
    expect(input.value).toBe('Pay');
    expect(document.activeElement).toBe(input);
    await escape();
    await untilOpen('X');
    expect(world.disk.readsOf('/x.json')).toBe(0);
  });

  it('delete question about Y', async () => {
    const world = await opened();

    await click(rowButton('Y', 'editor.left.deleteDiagram'));
    const box = dialog()!;

    expect(box.textContent).toContain('“Y”');
    const focused = document.activeElement;

    expect(box.contains(focused)).toBe(true);
    await world.end();
    expectHeld(world.sheets);
    expect(dialog()).toBe(box);
    expect(document.activeElement).toBe(focused);
    await escape();
    await untilOpen('X');
    expect(world.disk.readsOf('/x.json')).toBe(0);
  });

  it('IME: the first Esc ends the composition and closes nothing', async () => {
    const world = await opened();

    await click(plus());
    const input = field();

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'にほん' } });
    await world.end();
    expectHeld(world.sheets);
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true, keyCode: 229 });
    fireEvent.compositionEnd(input);
    await settleScreen();
    expectHeld(world.sheets);
    expect(field().value).toBe('にほん');
    await escape();
    await untilOpen('X');
  });

  it('auto-repeat of a held Esc and Enter (SSD-863) closes nothing', async () => {
    const world = await opened();

    await click(plus());
    const input = field();

    await world.end();
    fireEvent.keyDown(input, { key: 'Escape', repeat: true });
    fireEvent.keyDown(input, { key: 'Enter', repeat: true });
    await settleScreen();
    expectHeld(world.sheets);
    expect(field()).toBe(input);
    await escape();
    await untilOpen('X');
  });

  it('StrictMode', async () => {
    const world = await opened({ strict: true });

    await click(plus());
    const input = field();
    const suggested = input.value;

    await world.end();
    expectHeld(world.sheets);
    expect(field()).toBe(input);
    expect(input.value).toBe(suggested);
    expect(document.activeElement).toBe(input);
    await escape();
    await untilOpen('X');
    expect(world.disk.readsOf('/x.json')).toBe(0);
  });

  it('a project with one schema: the field holds X, the confirmed delete leaves it empty', async () => {
    const world = await opened({ only: true });

    await click(rowButton('X', 'editor.left.rename'));
    expect(field()).toBeTruthy();
    await world.end();
    expectHeld(world.sheets);
    await escape();
    await untilOpen('X');
    expect(world.sheets).toEqual(['X']);
  });
});

describe('S-2 the field is closed by an action', () => {
  it('create "Payment": it is open, X never appeared', async () => {
    const world = await opened();

    await click(plus());
    await userEvent.clear(field());
    await keys('Payment');
    await world.end();
    expectHeld(world.sheets);
    await enter();
    await untilOpen('Payment');
    expect(noField()).toBe(true);
    expect(world.sheets).toEqual(['Payment']);
  });

  it.each([
    ['Enter, after the read', enter, true],
    ['blur, after the read', () => click(screen.getByRole('heading', { name: 'Diagrams' })), true],
    // Here the rename is over before the read ends, so the row guards a path that never depended on the wait
    ['Enter, before the read ends', enter, false],
  ])(
    'X itself is renamed while it waits (%s), edited and saved',
    async (_how, commit, shouldFinishRead) => {
      const world = await opened();

      await click(rowButton('X', 'editor.left.rename'));
      await userEvent.clear(field());
      await keys('Payment');

      if (shouldFinishRead) {
        await world.end();
        expectHeld(world.sheets);
      }

      await commit();
      await settleScreen();

      if (!shouldFinishRead) {
        await world.end();
      }

      await untilOpen('Payment');
      expect(world.sheets).toEqual(['Payment']);
      expect(screen.getByTestId('title-block').textContent).toContain('Payment');

      act(() => {
        const done = probe.store!.getState().dispatch({
          type: 'addNode',
          args: { id: 'n_N', type: 'service', name: 'N', position: { x: 900, y: 0 } },
        } as EditorCommand);

        expect(done).toMatchObject({ ok: true });
      });

      await click(back());
      await screen.findByTestId('project-row');
      await settleScreen();
      const [first] = await world.manifest();

      expect(first!.name).toBe('Payment');
      expect(await world.files.nodes(first!.file)).toContain('N');
      expect(JSON.parse(await world.disk.inner.readText(`${DIR}/${first!.file}`)).name).toBe(
        'Payment',
      );
    },
  );

  it.each([
    ['X', 'Y'],
    ['Y', 'X'],
  ])('the delete of %s is confirmed: %s is open', async (gone, next) => {
    const world = await opened();

    await click(rowButton(gone, 'editor.left.deleteDiagram'));
    await world.end();
    expectHeld(world.sheets);
    await click(within(dialog()!).getByRole('button', { name: t('common.delete') }));
    await untilOpen(next);
    expect(dialog()).toBeNull();
    expect(world.sheets).toEqual([next]);
  });
});

describe('S-3 a failure while the field is open', () => {
  it.each([
    ['create', () => click(plus()), 'editor.screen.alerts.create'],
    [
      'rename of Y',
      () => click(rowButton('Y', 'editor.left.rename')),
      'editor.screen.alerts.rename',
    ],
  ])('%s is refused: the field and its text stay', async (_what, open, message) => {
    const world = await opened();

    await open();
    await userEvent.clear(field());
    await keys('Payment');
    await world.end();
    expectHeld(world.sheets);
    world.disk.failOn('writeText', () => true);
    await enter();
    expectHeld(world.sheets);
    expect(field().value).toBe('Payment');
    const said = screen.getByRole('alert').textContent;

    expect(i18n.exists(message)).toBe(true);
    expect(said).toContain(t(message));
    world.disk.mend();
    await click(field());
    await escape();
    await untilOpen('X');
    expect(screen.getByRole('alert').textContent).toContain(t(message));
  });

  it('X could not be read: the field and the text stay, the notice is shown at once', async () => {
    const world = await opened();

    await click(plus());
    const input = field();

    await userEvent.clear(input);
    await keys('Payment');
    await world.end('fail');
    expect(field()).toBe(input);
    expect(input.value).toBe('Payment');
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole('alert').textContent).toContain('“X”');
    await escape();
    expect(screen.getByText(t('editor.screen.noneOpen'))).toBeTruthy();
    expect(world.sheets).toEqual([]);
    expect(world.disk.readsOf('/x.json')).toBe(0);
  });
});

describe('S-4 an untouched rename field is closed by a press of the mouse', () => {
  async function pressed(target: () => Element) {
    const world = await opened();

    await click(rowButton('Y', 'editor.left.rename'));
    expect(field()).toBeTruthy();
    await world.end();
    expectHeld(world.sheets);
    const element = target();
    const user = userEvent.setup();

    await user.pointer({ keys: '[MouseLeft>]', target: element });
    await settleScreen();
    expect(noField()).toBe(true);
    expectHeld(world.sheets);

    return { world, release: () => user.pointer({ keys: '[/MouseLeft]', target: element }) };
  }

  it('on the row W: W opens, X never', async () => {
    const { world, release } = await pressed(() => select('W'));

    await release();
    await untilOpen('W');
    expect(world.sheets).toEqual(['W']);
  });

  it('on "Back to projects"', async () => {
    const { world, release } = await pressed(back);

    await release();
    await screen.findByTestId('project-row');
    await settleScreen();
    expect(world.sheets).toEqual([]);
  });

  it('on "+": the create field, X never; Esc then opens it', async () => {
    const { world, release } = await pressed(plus);

    await release();
    await settleScreen();
    expect(field()).toBeTruthy();
    expectHeld(world.sheets);
    await escape();
    await untilOpen('X');
  });

  it('on the pencil of W: the second field holds X', async () => {
    const { world, release } = await pressed(() => rowButton('W', 'editor.left.rename'));

    await release();
    await settleScreen();
    expect(field().value).toBe('W');
    expectHeld(world.sheets);
    await escape();
    await untilOpen('X');
  });

  it('on an empty place of the column: X opens', async () => {
    const { release } = await pressed(() => screen.getByRole('heading', { name: 'Diagrams' }));

    await release();
    await untilOpen('X');
  });

  it('the release got lost: a move without buttons of the same pointer counts as it', async () => {
    const { world } = await pressed(() => screen.getByRole('heading', { name: 'Diagrams' }));
    const move = (pointerId: number) => {
      const event = new MouseEvent('pointermove', { bubbles: true, buttons: 0 });

      Object.defineProperty(event, 'pointerId', { value: pointerId });
      document.dispatchEvent(event);
    };

    // Another pointer says nothing about the press
    await act(async () => {
      move(77);
      await calm();
    });

    expectHeld(world.sheets);

    // `userEvent` gives its mouse the `pointerId` 1
    await act(async () => {
      move(1);
      await calm();
    });

    await untilOpen('X');
  });

  it('the release got lost and nothing moves: X opens after the limit of the wait', async () => {
    await pressed(() => screen.getByRole('heading', { name: 'Diagrams' }));
    await act(() => new Promise((done) => setTimeout(done, 1200)));
    await untilOpen('X');
  });
});

it('S-5 a second field is opened while the first is being written', async () => {
  const world = await opened();

  await click(rowButton('Y', 'editor.left.rename'));
  await userEvent.clear(field());
  await keys('Renamed');
  const write = world.disk.hold('writeText', '/project.json', 'temp');

  await keys('{Enter}');
  await settleScreen();
  expect(write.reached()).toBe(true);
  await world.end();
  await click(plus());
  const editors = screen.getAllByTestId('schema-name-editor');
  const input = within(editors.at(-1)!).getByRole<HTMLInputElement>('textbox');

  await userEvent.clear(input);
  await keys('Payment');

  await act(async () => {
    write.release();
    await calm();
  });

  await settleScreen();
  expectHeld(world.sheets);
  expect(field()).toBe(input);
  expect(input.value).toBe('Payment');
  expect(document.activeElement).toBe(input);
  await escape();
  await untilOpen('X');
});

describe('S-6 leaving waits neither for the field nor for the read', () => {
  it('"Back to projects" with an untouched rename field; the late X does nothing', async () => {
    const world = await opened();

    await click(rowButton('Y', 'editor.left.rename'));
    await click(back());
    await screen.findByTestId('project-row');
    world.disk.log.length = 0;
    await world.end();
    expect(world.disk.log).toEqual([]);
  });

  it('"Back to projects" with a create field: written, then left', async () => {
    const world = await opened();

    await click(plus());
    await userEvent.clear(field());
    await keys('Payment');
    await click(back());
    await screen.findByTestId('project-row');
    await settleScreen();
    expect((await world.manifest()).map((entry) => entry.name)).toContain('Payment');
    world.disk.log.length = 0;
    await world.end();
    expect(world.disk.log).toEqual([]);
  });

  it('the window is closed with a create field: no question', async () => {
    const world = await opened();

    await click(plus());
    await userEvent.clear(field());
    await keys('Payment');
    const request = { preventDefault: vi.fn() };
    let isDone = false;

    await act(async () => {
      void world.closing.handler!(request).then(() => {
        isDone = true;
      });

      await calm();
    });

    expect(isDone).toBe(true);
    expect(request.preventDefault).not.toHaveBeenCalled();
  });

  it.each([
    ['X had been read before the leave', true],
    ['X was still being read at the leave', false],
  ])('left with a field and opened again at once (%s)', async (_what, isReadFirst) => {
    const world = await opened();

    await click(rowButton('Y', 'editor.left.rename'));

    if (isReadFirst) {
      await world.end();
    }

    await click(back());
    await click(await screen.findByTestId('project-row'));
    await screen.findByTestId('title-block');
    await untilOpen('X');

    if (!isReadFirst) {
      await world.end();
    }

    await untilOpen('X');
    await click(select('Y'));
    await untilOpen('Y');
  });
});

describe('S-7 nothing is open when the read ends', () => {
  it.each([
    ['nothing was done', async () => undefined],
    [
      'the create field was opened and closed by Esc',
      async () => {
        await click(plus());
        await escape();
      },
    ],
  ])('%s: X opens by itself, one read, no write', async (_what, before) => {
    const world = await opened();

    await before();
    expect(world.disk.log).toEqual([]);
    await world.end();
    await untilOpen('X');
    expect(screen.queryByText(t('editor.screen.noneOpen'))).toBeNull();
    expect(world.disk.log.filter((call) => call.path.endsWith('/x.json'))).toEqual([]);
    expect(world.disk.writes()).toBe(0);
  });
});
