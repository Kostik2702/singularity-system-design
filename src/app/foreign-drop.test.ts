import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { installForeignDropGuard } from './foreign-drop';
import { ScreenBoundary } from './screen-boundary';
import { canShowSystemMenu } from './system-menu';

// See docs/code/testing.md, "src/app: a drag from outside".

const DRAG_EVENTS = ['dragover', 'drop'] as const;

/** Every drag listener put on the window during a test is taken off after it: a module has no way to do it. */
let added: [string, EventListener, boolean | AddEventListenerOptions | undefined][] = [];

beforeAll(async () => {
  await initI18n('en');
});

beforeEach(() => {
  added = [];
  const add = window.addEventListener.bind(window) as typeof window.addEventListener;

  vi.spyOn(window, 'addEventListener').mockImplementation(
    (type: string, listener: unknown, options?: boolean | AddEventListenerOptions) => {
      if ((DRAG_EVENTS as readonly string[]).includes(type)) {
        added.push([type, listener as EventListener, options]);
      }

      add(type, listener as EventListener, options);
    },
  );
});

afterEach(() => {
  for (const [type, listener, options] of added) {
    window.removeEventListener(type, listener, options);
  }

  cleanup();
  document.body.replaceChildren();
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function put(html: string): HTMLElement {
  const box = document.createElement('div');

  box.innerHTML = html;
  document.body.append(box);

  return box;
}

interface Answer {
  isRefused: boolean;
  effect: string | undefined;
}

/** Sends one drag event the way the browser does; jsdom has no DragEvent. `types: null` is an event without data. */
function send(on: Element, type: string, types: readonly string[] | null): Answer {
  const data = types && { types: Object.freeze([...types]), dropEffect: 'move' };
  const event = new Event(type, { bubbles: true, cancelable: true });

  Object.defineProperty(event, 'dataTransfer', { value: data });
  const isRefused = !on.dispatchEvent(event);

  return { isRefused, effect: data?.dropEffect };
}

function refusals(on: Element, types: readonly string[] | null): boolean[] {
  return DRAG_EVENTS.map((type) => send(on, type, types).isRefused);
}

const REFUSED = [true, true];
const LET_THROUGH = [false, false];

describe('S-8 what is dropped and where decides', () => {
  beforeEach(() => installForeignDropGuard());

  const TEXT = ['text/plain'];
  const FIELD = '<input>';

  it.each([
    [TEXT, 'an input', { html: FIELD, expected: LET_THROUGH }],
    [
      ['text/plain', 'text/html'],
      'a textarea',
      { html: '<textarea></textarea>', expected: LET_THROUGH },
    ],
    [['text/html', 'text/plain'], 'an input', { html: FIELD, expected: LET_THROUGH }],
    [TEXT, 'a number', { html: '<input type="number">', expected: LET_THROUGH }],
    [TEXT, 'a search', { html: '<input type="search">', expected: LET_THROUGH }],
    [TEXT, 'an editable element', { html: '<div contenteditable></div>', expected: LET_THROUGH }],
    [TEXT, 'a read-only input', { html: '<input readonly>', expected: REFUSED }],
    [TEXT, 'a read-only textarea', { html: '<textarea readonly></textarea>', expected: REFUSED }],
    [TEXT, 'a disabled input', { html: '<input disabled>', expected: REFUSED }],
    [
      TEXT,
      'an input in a disabled group',
      { html: '<fieldset disabled><input></fieldset>', expected: REFUSED },
    ],
    [TEXT, 'a checkbox', { html: '<input type="checkbox">', expected: REFUSED }],
    [TEXT, 'a file field', { html: '<input type="file">', expected: REFUSED }],
    [TEXT, 'a button', { html: '<button>b</button>', expected: REFUSED }],
    [TEXT, 'an own link', { html: '<a href="https://example.com/">a</a>', expected: REFUSED }],
    [TEXT, 'a plain element', { html: '<div></div>', expected: REFUSED }],
    [['Files', 'text/plain'], 'an input', { html: FIELD, expected: REFUSED }],
    [
      ['text/plain', 'Files'],
      'an editable element',
      { html: '<div contenteditable></div>', expected: REFUSED },
    ],
    [['Files'], 'an input', { html: FIELD, expected: REFUSED }],
    [['Files'], 'a file field', { html: '<input type="file">', expected: REFUSED }],
    [['Files'], 'a plain element', { html: '<div></div>', expected: REFUSED }],
    [['text/uri-list', 'text/plain'], 'an input', { html: FIELD, expected: REFUSED }],
    [
      ['text/plain', 'text/uri-list', 'text/html'],
      'a textarea',
      { html: '<textarea></textarea>', expected: REFUSED },
    ],
    [['text/uri-list'], 'an input', { html: FIELD, expected: REFUSED }],
    [
      ['text/uri-list', 'text/html', 'Files'],
      'a picture of a page on an input',
      { html: FIELD, expected: REFUSED },
    ],
    [['text/html'], 'an input, no plain text', { html: FIELD, expected: REFUSED }],
    [['application/x-ssd-node-type'], 'an input', { html: FIELD, expected: REFUSED }],
    [
      ['application/x-ssd-node-type', 'Files'],
      'a plain element',
      { html: '<div></div>', expected: REFUSED },
    ],
    [[], 'an input, an unknown drag', { html: FIELD, expected: REFUSED }],
    [[], 'a plain element, an unknown drag', { html: '<div></div>', expected: REFUSED }],
    [null, 'a plain element, no data at all', { html: '<div></div>', expected: REFUSED }],
    [null, 'an input, no data at all', { html: FIELD, expected: REFUSED }],
  ])('%j on %s', (types, _name, { html, expected }) => {
    const box = put(html);
    const on = box.querySelector('input') ?? box.firstElementChild!;

    expect(refusals(on, types)).toEqual(expected);
  });

  it('a refused drag is told "not here", the data of a text for a field is not touched', () => {
    const box = put('<p></p><input>');
    const place = box.querySelector('p')!;

    for (const types of [['Files'], ['text/uri-list', 'text/plain'], TEXT, []]) {
      expect(send(place, 'dragover', types)).toEqual({ isRefused: true, effect: 'none' });
    }

    const field = box.querySelector('input')!;

    expect(send(field, 'dragover', TEXT)).toEqual({ isRefused: false, effect: 'move' });
  });

  it('the field is asked at the moment of the event: read-only under a window opened later, and back', () => {
    const field = put(FIELD).querySelector('input')!;

    expect(refusals(field, TEXT)).toEqual(LET_THROUGH);
    field.readOnly = true;
    expect(refusals(field, TEXT)).toEqual(REFUSED);
    field.readOnly = false;
    expect(refusals(field, TEXT)).toEqual(LET_THROUGH);
  });

  it('a page handler after the guard has the last word on the effect: this is how the sheet takes a node', () => {
    const sheet = put('<div><b></b></div>').firstElementChild!;
    const seen: string[] = [];

    sheet.addEventListener('dragover', (event) => {
      const data = (event as DragEvent).dataTransfer!;

      seen.push(data.dropEffect);
      data.dropEffect = 'copy';
    });

    const on = sheet.querySelector('b')!;

    expect(send(on, 'dragover', ['application/x-ssd-node-type'])).toEqual({
      isRefused: true,
      effect: 'copy',
    });
    expect(seen, 'the guard has already spoken').toEqual(['none']);
  });

  it('takes the same places for editable as the system menu does', () => {
    // A fixed sequence, so that a failure comes back on the next run.
    let seed = 845;
    const pick = <Item>(from: readonly Item[]): Item => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;

      return from[Math.floor((seed / 2 ** 31) * from.length)]!;
    };

    const INPUTS = 'text search email url tel password number checkbox radio range color file date';
    const leaf = () => {
      const state = pick(['', '', '', ' readonly', ' disabled']);

      return pick([
        () => `<input type="${pick(INPUTS.split(' '))}"${state} data-on>`,
        () => `<input${state} data-on>`,
        () => `<textarea${state} data-on></textarea>`,
        () => `<select${state} data-on></select>`,
        () => `<b data-on>x</b>`,
        () => `<button${state} data-on>x</button>`,
      ])();
    };

    const wraps = [
      (inner: string) => `<div>${inner}</div>`,
      (inner: string) => `<div contenteditable>${inner}</div>`,
      (inner: string) => `<div contenteditable="false">${inner}</div>`,
      (inner: string) => `<div contenteditable="plaintext-only">${inner}</div>`,
      (inner: string) => `<fieldset disabled>${inner}</fieldset>`,
      (inner: string) => `<fieldset disabled><legend>${inner}</legend></fieldset>`,
      (inner: string) => `<label>${inner}</label>`,
    ];
    const answers = { allowed: 0, refused: 0 };

    for (let i = 0; i < 1500; i += 1) {
      let html = leaf();

      for (let depth = pick([0, 1, 2, 3]); depth > 0; depth -= 1) {
        html = pick(wraps)(html);
      }

      const box = put(html);
      const on = box.querySelector('[data-on]')!;
      const isAllowed = canShowSystemMenu(on, 5, 5);

      answers[isAllowed ? 'allowed' : 'refused'] += 1;
      expect(refusals(on, TEXT), html).toEqual(isAllowed ? LET_THROUGH : REFUSED);
      box.remove();
    }

    expect(Math.min(answers.allowed, answers.refused), 'both answers are met').toBeGreaterThan(300);
  });
});

describe('S-13 the guard depends neither on the screen nor on other handlers', () => {
  /** A file is refused on the place; a text for the field next to it is not. */
  const expectGuard = (place: Element) => {
    const field = put('<input>').querySelector('input')!;

    expect(refusals(place, ['Files'])).toEqual(REFUSED);
    expect(refusals(place, ['text/plain'])).toEqual(REFUSED);
    expect(refusals(field, ['text/plain'])).toEqual(LET_THROUGH);
  };

  it('without the guard nothing is refused (specimen)', () => {
    expect(refusals(put('<p>x</p>').firstElementChild!, ['Files'])).toEqual(LET_THROUGH);
  });

  it('a screen failed while drawing, the error panel is in its place', () => {
    installForeignDropGuard();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Broken = () => {
      throw new Error('broken screen');
    };

    render(createElement(ScreenBoundary, { onBack: () => {}, children: createElement(Broken) }));
    expectGuard(screen.getByRole('alert'));
    expectGuard(screen.getByRole('heading'));
  });

  it('the React tree is taken off the page', () => {
    installForeignDropGuard();
    const { unmount, container } = render(createElement('p', null, 'x'));

    act(() => unmount());
    expect(container.childNodes).toHaveLength(0);
    expectGuard(container);
    expectGuard(document.body);
  });

  it('the element under the mouse stops the event, in either phase', () => {
    installForeignDropGuard();
    const place = put('<p>x</p>').firstElementChild!;

    for (const type of DRAG_EVENTS) {
      for (const capture of [true, false]) {
        place.addEventListener(type, (event) => event.stopImmediatePropagation(), capture);
        place.parentElement!.addEventListener(type, (event) => event.stopPropagation(), capture);
      }
    }

    expectGuard(place);
  });

  it('the guard is installed a second time', () => {
    installForeignDropGuard();
    installForeignDropGuard();

    for (const type of DRAG_EVENTS) {
      expect(
        new Set(added.filter(([item]) => item === type).map(([, listener]) => listener)).size,
        type,
      ).toBe(1);
    }

    expectGuard(put('<p>x</p>').firstElementChild!);
  });

  it('a second copy of the module installs its own: two guards answer as one', async () => {
    installForeignDropGuard();
    vi.resetModules();
    const again = await import('./foreign-drop');

    expect(again.installForeignDropGuard, 'another copy').not.toBe(installForeignDropGuard);
    again.installForeignDropGuard();
    expect(added).toHaveLength(4);
    expectGuard(put('<p>x</p>').firstElementChild!);
  });
});

describe('S-13 main.tsx installs the guard everywhere, before the first drawing', () => {
  const seen: { atRender: boolean[] | null } = { atRender: null };

  beforeEach(() => {
    vi.resetModules();
    seen.atRender = null;
    put('<div id="root"></div>');
    vi.doMock('./App', () => ({ App: () => null }));

    vi.doMock('react-dom/client', () => ({
      createRoot: () => ({
        render: () => {
          seen.atRender = refusals(document.body, ['Files']);
        },
      }),
    }));
  });

  afterAll(() => {
    vi.doUnmock('./App');
    vi.doUnmock('react-dom/client');
    vi.resetModules();
  });

  it.each([
    { where: 'in the app window', tauri: true, dev: false },
    { where: 'in the app window', tauri: true, dev: true },
    { where: 'in a browser', tauri: false, dev: false },
    { where: 'in a browser', tauri: false, dev: true },
  ])('$where, development $dev', async ({ tauri, dev }) => {
    vi.stubEnv('DEV', dev);

    if (tauri) {
      Object.assign(window, { __TAURI_INTERNALS__: {} });
    }

    await import('./main');
    expect(seen.atRender, 'when the page is first drawn').toEqual(REFUSED);
    expect(refusals(document.body, ['Files']), 'and after it').toEqual(REFUSED);
    expect(added.map(([type]) => type)).toEqual(['dragover', 'drop']);
  });
});
