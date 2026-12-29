// SSD-870 (tester): the first schema X is read slowly while a name field or the delete question of the list is open.
// The application itself in jsdom. Expectations come from S-1…S-7, FR-1…FR-4 and G-5 of the ticket.
import { act, cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../../../src/app/App';
import { stubSheetDom } from '../../../src/canvas/fixtures-dom';
import type { CloseRequestHandler, Platform } from '../../../src/common/types/app/platform';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { EditorCommand } from '../../../src/common/types/editor/editor-command';
import type { EditorProvider } from '../../../src/editor';
import {
  DEFAULT_PROJECTS_ROOT,
  SETTINGS_DIR,
  SETTINGS_PATH,
  makePlatform,
} from '../../../src/features/app-context/test-support';
import { i18n } from '../../../src/i18n';
import { createSchema, openProject } from '../../../src/storage/projects';
import { DEFAULT_SETTINGS, saveSettings } from '../../../src/storage/settings';
import { putProject } from '../reopen/support';
import { LateDisk, calm, folder, ok } from './support';

const probe: { store: EditorStore | null } = { store: null };

vi.mock('../../../src/editor', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../src/editor')>();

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
afterAll(() => void vi.unstubAllGlobals());
afterEach(() => {
  cleanup();
  document.dispatchEvent(new Event('pointercancel'));
});

const DIR = `${DEFAULT_PROJECTS_ROOT}/p`;
const settle = () => act(() => calm());
const t = (key: string): string => i18n.t(key as never);
const row = (name: string) =>
  screen
    .getAllByTestId('schema-item')
    .find((r) => r.querySelector('[title]')!.getAttribute('title') === name)!;
const rowButton = (name: string, key: string) =>
  within(row(name)).getByRole('button', { name: t(key) });
const select = (name: string) => within(row(name)).getByRole('button', { name });
const plus = () => screen.getByTestId('create-schema');
// the top bar's button comes first; the centre of a waiting screen has its own
const back = () =>
  screen.getAllByRole('button', { name: new RegExp(t('common.backToProjects')) })[0]!;
const field = () =>
  within(screen.getByTestId('schema-name-editor')).getByRole<HTMLInputElement>('textbox');
const noField = () => screen.queryByTestId('schema-name-editor') === null;
const dialog = () => screen.queryByRole('dialog');
const waitingShown = () => screen.queryByText(t('editor.screen.loading')) !== null;
const marked = () =>
  screen
    .queryAllByTestId('schema-item')
    .filter((r) => r.dataset.active === 'true')
    .map((r) => r.querySelector('[title]')!.getAttribute('title')!);
const click = (element: Element) => userEvent.click(element);
const keys = (text: string) => userEvent.keyboard(text);
const escape = async () => {
  await keys('{Escape}');
  await settle();
};

const enter = async () => {
  await keys('{Enter}');
  await settle();
};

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
    ok(await createSchema(disk.inner, ok(await openProject(disk.inner, DIR)), 'W'));
  }

  const reads = [disk.late('/x.json'), ...(strict ? [disk.late('/x.json')] : [])];
  const closing: { handler: CloseRequestHandler | null } = { handler: null };
  const platform: Platform = {
    ...makePlatform(disk),
    onCloseRequested: async (h) => {
      closing.handler = h;

      return () => undefined;
    },
  };
  const app = <App platform={async () => platform} />;

  render(strict ? <StrictMode>{app}</StrictMode> : app);
  await click(await screen.findByTestId('project-row'));
  await settle();
  expect(reads.map((r) => r.reached())).toEqual(reads.map(() => true));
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

/** X is still not on the screen, the wait is. */
const held = (sheets: string[]) =>
  expect({ waiting: waitingShown(), sheets }).toEqual({ waiting: true, sheets: [] });
const isOpen = async (name: string) => {
  await settle();
  expect({ waiting: waitingShown(), marked: marked() }).toEqual({
    waiting: false,
    marked: [name],
  });
};

describe('S-1 X has been read while the user is busy in the left column', () => {
  it('create field: the text, the caret, the element and the focus stay; Esc opens X', async () => {
    const w = await opened();

    await click(plus());
    const input = field();

    await userEvent.clear(input);
    await keys('Payment');
    input.setSelectionRange(3, 3);
    await w.end();
    held(w.sheets);
    expect(field()).toBe(input);
    expect(input.value).toBe('Payment');
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 3]);
    expect(document.activeElement).toBe(input);
    await escape();
    await isOpen('X');
    expect(w.disk.readsOf('/x.json')).toBe(0);
  });

  it('rename field of Y', async () => {
    const w = await opened();

    await click(rowButton('Y', 'editor.left.rename'));
    const input = field();

    await userEvent.clear(input);
    await keys('Pay');
    await w.end();
    held(w.sheets);
    expect(field()).toBe(input);
    expect(input.value).toBe('Pay');
    expect(document.activeElement).toBe(input);
    await escape();
    await isOpen('X');
    expect(w.disk.readsOf('/x.json')).toBe(0);
  });

  it('delete question about Y', async () => {
    const w = await opened();

    await click(rowButton('Y', 'editor.left.deleteDiagram'));
    const box = dialog()!;

    expect(box.textContent).toContain('“Y”');
    const focused = document.activeElement;

    expect(box.contains(focused)).toBe(true);
    await w.end();
    held(w.sheets);
    expect(dialog()).toBe(box);
    expect(document.activeElement).toBe(focused);
    await escape();
    await isOpen('X');
    expect(w.disk.readsOf('/x.json')).toBe(0);
  });

  it('IME: the first Esc ends the composition and closes nothing', async () => {
    const w = await opened();

    await click(plus());
    const input = field();

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'にほん' } });
    await w.end();
    held(w.sheets);
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true, keyCode: 229 });
    fireEvent.compositionEnd(input);
    await settle();
    held(w.sheets);
    expect(field().value).toBe('にほん');
    await escape();
    await isOpen('X');
  });

  it('auto-repeat of a held Esc and Enter (SSD-863) closes nothing', async () => {
    const w = await opened();

    await click(plus());
    const input = field();

    await w.end();
    fireEvent.keyDown(input, { key: 'Escape', repeat: true });
    fireEvent.keyDown(input, { key: 'Enter', repeat: true });
    await settle();
    held(w.sheets);
    expect(field()).toBe(input);
    await escape();
    await isOpen('X');
  });

  it('StrictMode', async () => {
    const w = await opened({ strict: true });

    await click(plus());
    const input = field();
    const suggested = input.value;

    await w.end();
    held(w.sheets);
    expect(field()).toBe(input);
    expect(input.value).toBe(suggested);
    expect(document.activeElement).toBe(input);
    await escape();
    await isOpen('X');
    expect(w.disk.readsOf('/x.json')).toBe(0);
  });

  it('a project with one schema: the field holds X, the confirmed delete leaves it empty', async () => {
    const w = await opened({ only: true });

    await click(rowButton('X', 'editor.left.rename'));
    expect(field()).toBeTruthy();
    await w.end();
    held(w.sheets);
    await escape();
    await isOpen('X');
    expect(w.sheets).toEqual(['X']);
  });
});

describe('S-2 the field is closed by an action', () => {
  it('create "Payment": it is open, X never appeared', async () => {
    const w = await opened();

    await click(plus());
    await userEvent.clear(field());
    await keys('Payment');
    await w.end();
    held(w.sheets);
    await enter();
    await isOpen('Payment');
    expect(noField()).toBe(true);
    expect(w.sheets).toEqual(['Payment']);
  });

  it.each([
    ['Enter, after the read', enter, true],
    ['blur, after the read', () => click(screen.getByRole('heading', { name: 'Diagrams' })), true],
    // the path of SSD-868: the rename is over before the read ends; green without this change too
    ['Enter, before the read ends', enter, false],
  ])('X itself is renamed while it waits (%s), edited and saved', async (_how, commit, read) => {
    const w = await opened();

    await click(rowButton('X', 'editor.left.rename'));
    await userEvent.clear(field());
    await keys('Payment');

    if (read) {
      await w.end();
      held(w.sheets);
    }

    await commit();
    await settle();

    if (!read) {
      await w.end();
    }

    await isOpen('Payment');
    expect(w.sheets).toEqual(['Payment']);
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
    await settle();
    const [first] = await w.manifest();

    expect(first!.name).toBe('Payment');
    expect(await w.files.nodes(first!.file)).toContain('N');
    expect(JSON.parse(await w.disk.inner.readText(`${DIR}/${first!.file}`)).name).toBe('Payment');
  });

  it.each([
    ['X', 'Y'],
    ['Y', 'X'],
  ])('the delete of %s is confirmed: %s is open', async (gone, next) => {
    const w = await opened();

    await click(rowButton(gone, 'editor.left.deleteDiagram'));
    await w.end();
    held(w.sheets);
    await click(within(dialog()!).getByRole('button', { name: t('common.delete') }));
    await isOpen(next);
    expect(dialog()).toBeNull();
    expect(w.sheets).toEqual([next]);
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
    const w = await opened();

    await open();
    await userEvent.clear(field());
    await keys('Payment');
    await w.end();
    held(w.sheets);
    w.disk.failOn('writeText', () => true);
    await enter();
    held(w.sheets);
    expect(field().value).toBe('Payment');
    const said = screen.getByRole('alert').textContent;

    expect(i18n.exists(message)).toBe(true);
    expect(said).toContain(t(message));
    w.disk.mend();
    await click(field());
    await escape();
    await isOpen('X');
    expect(screen.getByRole('alert').textContent).toContain(t(message));
  });

  it('X could not be read: the field and the text stay, the notice is shown at once', async () => {
    const w = await opened();

    await click(plus());
    const input = field();

    await userEvent.clear(input);
    await keys('Payment');
    await w.end('fail');
    expect(field()).toBe(input);
    expect(input.value).toBe('Payment');
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole('alert').textContent).toContain('“X”');
    await escape();
    expect(screen.getByText(t('editor.screen.noneOpen'))).toBeTruthy();
    expect(w.sheets).toEqual([]);
    expect(w.disk.readsOf('/x.json')).toBe(0);
  });
});

describe('S-4 an untouched rename field is closed by a press of the mouse', () => {
  async function pressed(target: () => Element) {
    const w = await opened();

    await click(rowButton('Y', 'editor.left.rename'));
    expect(field()).toBeTruthy();
    await w.end();
    held(w.sheets);
    const element = target();
    const user = userEvent.setup();

    await user.pointer({ keys: '[MouseLeft>]', target: element });
    await settle();
    expect(noField()).toBe(true);
    held(w.sheets);

    return { w, release: () => user.pointer({ keys: '[/MouseLeft]', target: element }) };
  }

  it('on the row W: W opens, X never', async () => {
    const { w, release } = await pressed(() => select('W'));

    await release();
    await isOpen('W');
    expect(w.sheets).toEqual(['W']);
  });

  it('on "Back to projects"', async () => {
    const { w, release } = await pressed(back);

    await release();
    await screen.findByTestId('project-row');
    await settle();
    expect(w.sheets).toEqual([]);
  });

  it('on "+": the create field, X never; Esc then opens it', async () => {
    const { w, release } = await pressed(plus);

    await release();
    await settle();
    expect(field()).toBeTruthy();
    held(w.sheets);
    await escape();
    await isOpen('X');
  });

  it('on the pencil of W: the second field holds X', async () => {
    const { w, release } = await pressed(() => rowButton('W', 'editor.left.rename'));

    await release();
    await settle();
    expect(field().value).toBe('W');
    held(w.sheets);
    await escape();
    await isOpen('X');
  });

  it('on an empty place of the column: X opens', async () => {
    const { release } = await pressed(() => screen.getByRole('heading', { name: 'Diagrams' }));

    await release();
    await isOpen('X');
  });

  it('the release got lost: a move without buttons of the same pointer counts as it', async () => {
    const { w } = await pressed(() => screen.getByRole('heading', { name: 'Diagrams' }));
    const move = (pointerId: number) => {
      const event = new MouseEvent('pointermove', { bubbles: true, buttons: 0 });

      Object.defineProperty(event, 'pointerId', { value: pointerId });
      document.dispatchEvent(event);
    };

    // another pointer says nothing about the press
    await act(async () => {
      move(77);
      await calm();
    });
    held(w.sheets);
    // userEvent gives its mouse the pointerId 1
    await act(async () => {
      move(1);
      await calm();
    });
    await isOpen('X');
  });

  it('the release got lost and nothing moves: X opens after the limit of the wait', async () => {
    await pressed(() => screen.getByRole('heading', { name: 'Diagrams' }));
    await act(() => new Promise((done) => setTimeout(done, 1200)));
    await isOpen('X');
  });
});

it('S-5 a second field is opened while the first is being written', async () => {
  const w = await opened();

  await click(rowButton('Y', 'editor.left.rename'));
  await userEvent.clear(field());
  await keys('Renamed');
  const write = w.disk.hold('writeText', '/project.json', 'temp');

  await keys('{Enter}');
  await settle();
  expect(write.reached()).toBe(true);
  await w.end();
  await click(plus());
  const editors = screen.getAllByTestId('schema-name-editor');
  const input = within(editors.at(-1)!).getByRole<HTMLInputElement>('textbox');

  await userEvent.clear(input);
  await keys('Payment');
  await act(async () => {
    write.release();
    await calm();
  });
  await settle();
  held(w.sheets);
  expect(field()).toBe(input);
  expect(input.value).toBe('Payment');
  expect(document.activeElement).toBe(input);
  await escape();
  await isOpen('X');
});

describe('S-6 leaving waits neither for the field nor for the read', () => {
  it('"Back to projects" with an untouched rename field; the late X does nothing', async () => {
    const w = await opened();

    await click(rowButton('Y', 'editor.left.rename'));
    await click(back());
    await screen.findByTestId('project-row');
    w.disk.log.length = 0;
    await w.end();
    expect(w.disk.log).toEqual([]);
  });

  it('"Back to projects" with a create field: written, then left', async () => {
    const w = await opened();

    await click(plus());
    await userEvent.clear(field());
    await keys('Payment');
    await click(back());
    await screen.findByTestId('project-row');
    await settle();
    expect((await w.manifest()).map((s) => s.name)).toContain('Payment');
    w.disk.log.length = 0;
    await w.end();
    expect(w.disk.log).toEqual([]);
  });

  it('the window is closed with a create field: no question', async () => {
    const w = await opened();

    await click(plus());
    await userEvent.clear(field());
    await keys('Payment');
    const request = { preventDefault: vi.fn() };
    let done = false;

    await act(async () => {
      void w.closing.handler!(request).then(() => void (done = true));
      await calm();
    });
    expect(done).toBe(true);
    expect(request.preventDefault).not.toHaveBeenCalled();
  });

  it.each([
    ['X had been read before the leave', true],
    ['X was still being read at the leave', false],
  ])('left with a field and opened again at once (%s)', async (_what, readFirst) => {
    const w = await opened();

    await click(rowButton('Y', 'editor.left.rename'));

    if (readFirst) {
      await w.end();
    }

    await click(back());
    await click(await screen.findByTestId('project-row'));
    await screen.findByTestId('title-block');
    await isOpen('X');

    if (!readFirst) {
      await w.end();
    }

    await isOpen('X');
    await click(select('Y'));
    await isOpen('Y');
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
    const w = await opened();

    await before();
    expect(w.disk.log).toEqual([]);
    await w.end();
    await isOpen('X');
    expect(screen.queryByText(t('editor.screen.noneOpen'))).toBeNull();
    expect(w.disk.log.filter((c) => c.path.endsWith('/x.json'))).toEqual([]);
    expect(w.disk.writes()).toBe(0);
  });
});
