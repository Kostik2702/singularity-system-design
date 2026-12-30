import { act, cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18n } from '@/i18n';
import { ScreenBoundary } from './screen-boundary';
import { canShowSystemMenu, installSystemMenuGuard } from './system-menu';

// SSD-840. The real right click, real text rectangles and the built page are in tests/e2e/platform/system-menu.spec.ts.
// Here: the rule on elements that need no layout, the listener next to what may get in its way, and where main.tsx
// installs it. jsdom has no layout: `elementFromPoint` and the rectangles of a range are set by hand.

/** Every `contextmenu` listener put on the window during a test is taken off after it: a module has no way to do it. */
let added: [EventListener, boolean | AddEventListenerOptions | undefined][] = [];

beforeAll(async () => {
  await initI18n('en');
});
beforeEach(() => {
  added = [];
  const add = window.addEventListener.bind(window) as typeof window.addEventListener;

  vi.spyOn(window, 'addEventListener').mockImplementation(
    (type: string, listener: unknown, options?: boolean | AddEventListenerOptions) => {
      if (type === 'contextmenu') {
        added.push([listener as EventListener, options]);
      }

      add(type, listener as EventListener, options);
    },
  );
});
afterEach(() => {
  for (const [listener, options] of added) {
    window.removeEventListener('contextmenu', listener, options);
  }

  cleanup();
  document.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
  Reflect.deleteProperty(document, 'elementFromPoint');
  Reflect.deleteProperty(Range.prototype, 'getClientRects');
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

/** Sends the menu event the way the browser does; true when it was refused. */
function isMenuRefused(on: Element, x = 5, y = 5): boolean {
  return !on.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }),
  );
}

describe('allowsSystemMenu: fields', () => {
  it.each([
    ['no type', '<input>', true],
    ['an unknown type (a text field for the browser)', '<input type="nonsense">', true],
    ['text', '<input type="TEXT">', true],
    ['search', '<input type="search">', true],
    ['number', '<input type="number">', true],
    ['several lines', '<textarea></textarea>', true],
    ['checkbox', '<input type="checkbox">', false],
    ['radio', '<input type="radio">', false],
    ['range', '<input type="range">', false],
    ['colour', '<input type="color">', false],
    ['file', '<input type="file">', false],
    ['button', '<input type="button" value="b">', false],
    ['read-only', '<input readonly>', false],
    ['read-only, several lines', '<textarea readonly></textarea>', false],
    ['disabled', '<input disabled>', false],
    ['in a disabled group', '<fieldset disabled><input></fieldset>', false],
    [
      'in the legend of a disabled group',
      '<fieldset disabled><legend><input></legend></fieldset>',
      true,
    ],
    ['editable element', '<div contenteditable><b>x</b></div>', true],
    [
      'not editable part of an editable element',
      '<div contenteditable><b contenteditable="false">x</b></div>',
      false,
    ],
    ['plain element', '<p>x</p>', false],
  ])('%s', (_name, html, allowed) => {
    const box = put(html);
    const on = box.querySelector('input, textarea, b') ?? box.firstElementChild!;

    expect(canShowSystemMenu(on, 5, 5)).toBe(allowed);
  });

  it('asks the field at the moment of the click: read-only under a window opened later, and back', () => {
    const field = put('<input>').querySelector('input')!;

    expect(canShowSystemMenu(field, 5, 5)).toBe(true);
    field.readOnly = true;
    expect(canShowSystemMenu(field, 5, 5)).toBe(false);
    field.readOnly = false;
    expect(canShowSystemMenu(field, 5, 5)).toBe(true);
  });

  it('a read-only field under a selection of the whole page stays without the menu', () => {
    const box = put('<p>one</p><input readonly value="two"><p>three</p>');
    const field = box.querySelector('input')!;

    document.getSelection()!.selectAllChildren(box);
    document.elementFromPoint = () => box.querySelector('p');
    Range.prototype.getClientRects = () => [new DOMRect(0, 0, 50, 50)] as unknown as DOMRectList;
    expect(canShowSystemMenu(box.querySelector('p'), 5, 5)).toBe(true); // specimen: here the text would allow it
    expect(canShowSystemMenu(field, 5, 5)).toBe(false);
  });
});

describe('allowsSystemMenu: selected text that cannot be selected by hand', () => {
  // WebKit (the app on a Mac and Linux) knows only the prefixed property, so one of the two is enough
  it.each([
    ['neither property', 'auto', 'auto', true],
    ['the plain property only', 'none', '', false],
    ['the prefixed property only', undefined, 'none', false],
  ])('%s', (_name, plain, prefixed, allowed) => {
    const text = put('<p>words</p>').firstElementChild!;

    document.getSelection()!.selectAllChildren(text);
    document.elementFromPoint = () => text;
    Range.prototype.getClientRects = () => [new DOMRect(0, 0, 50, 50)] as unknown as DOMRectList;
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      userSelect: plain,
      getPropertyValue: (name: string) => (name === '-webkit-user-select' ? prefixed : ''),
    } as unknown as CSSStyleDeclaration);
    expect(canShowSystemMenu(text, 5, 5)).toBe(allowed);
  });
});

describe('S-8 the ban depends neither on the screen nor on other handlers', () => {
  /** The place is refused, the field next to it is not. */
  const expectBan = (place: Element) => {
    const field = put('<input>').querySelector('input')!;

    expect(isMenuRefused(place)).toBe(true);
    expect(isMenuRefused(field)).toBe(false);
  };

  it('without the listener nothing is refused (specimen)', () => {
    expect(isMenuRefused(put('<p>x</p>').firstElementChild!)).toBe(false);
  });

  it('a screen failed while drawing, the error panel is in its place', () => {
    installSystemMenuGuard();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Broken = () => {
      throw new Error('broken screen');
    };

    render(createElement(ScreenBoundary, { onBack: () => {}, children: createElement(Broken) }));
    expectBan(screen.getByRole('alert'));
    expectBan(screen.getByRole('heading'));
  });

  it('the React tree is taken off the page', () => {
    installSystemMenuGuard();
    const { unmount, container } = render(createElement('p', null, 'x'));

    act(() => unmount());
    expect(container.childNodes).toHaveLength(0);
    expectBan(container);
    expectBan(document.body);
  });

  it('the element under the mouse stops the event, in either phase', () => {
    installSystemMenuGuard();
    const place = put('<p>x</p>').firstElementChild!;

    for (const capture of [true, false]) {
      place.addEventListener('contextmenu', (event) => event.stopImmediatePropagation(), capture);
      place.parentElement!.addEventListener(
        'contextmenu',
        (event) => event.stopPropagation(),
        capture,
      );
    }

    expectBan(place);
  });

  it('the listener is installed a second time', () => {
    installSystemMenuGuard();
    installSystemMenuGuard();
    expect(new Set(added.map(([listener]) => listener)).size).toBe(1);
    expectBan(put('<p>x</p>').firstElementChild!);
  });
});

describe('S-9 main.tsx installs the listener in the built app only', () => {
  const seen: { atRender: boolean | null } = { atRender: null };

  beforeEach(() => {
    vi.resetModules();
    seen.atRender = null;
    put('<div id="root"></div>');
    vi.doMock('./App', () => ({ App: () => null }));
    vi.doMock('react-dom/client', () => ({
      createRoot: () => ({
        render: () => {
          seen.atRender = isMenuRefused(document.body);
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
    { where: 'in the app window', tauri: true, dev: false, installed: true },
    { where: 'in the app window', tauri: true, dev: true, installed: false },
    { where: 'in a browser', tauri: false, dev: false, installed: false },
    { where: 'in a browser', tauri: false, dev: true, installed: false },
  ])('$where, development $dev: installed $installed', async ({ tauri, dev, installed }) => {
    vi.stubEnv('DEV', dev);

    if (tauri) {
      Object.assign(window, { __TAURI_INTERNALS__: {} });
    }

    await import('./main');
    // already in force when the page is first drawn, and still after it
    expect(seen.atRender).toBe(installed);
    expect(isMenuRefused(document.body)).toBe(installed);
    expect(added).toHaveLength(installed ? 1 : 0);
  });
});
