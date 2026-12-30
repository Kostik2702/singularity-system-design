import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shortcutFor, useEditorShortcuts } from './shortcuts';

function press(init: KeyboardEventInit, target: Element = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

  Object.defineProperty(event, 'target', { value: target });

  return event;
}

function field(html: string) {
  const host = document.createElement('div');

  host.innerHTML = html;
  document.body.append(host);

  return host.firstElementChild as Element;
}

describe('shortcutFor', () => {
  it('maps Ctrl+Z, Ctrl+Shift+Z, Ctrl+S and the same with Cmd outside a field', () => {
    expect(shortcutFor(press({ key: 'z', ctrlKey: true }))).toBe('undo');
    expect(shortcutFor(press({ key: 'z', metaKey: true }))).toBe('undo');
    expect(shortcutFor(press({ key: 'Z', ctrlKey: true, shiftKey: true }))).toBe('redo');
    expect(shortcutFor(press({ key: 's', metaKey: true }))).toBe('save');
  });

  it('ignores keys without Ctrl or Cmd, with Alt, and other letters', () => {
    expect(shortcutFor(press({ key: 'z' }))).toBeNull();
    expect(shortcutFor(press({ key: 's' }))).toBeNull();
    expect(shortcutFor(press({ key: 'z', ctrlKey: true, altKey: true }))).toBeNull();
    expect(shortcutFor(press({ key: 'q', ctrlKey: true }))).toBeNull();
    expect(shortcutFor(press({ key: 's', ctrlKey: true, shiftKey: true }))).toBeNull();
  });

  it('reads a layout with other letters by the physical key', () => {
    expect(shortcutFor(press({ key: 'я', code: 'KeyZ', ctrlKey: true }))).toBe('undo');
    expect(shortcutFor(press({ key: 'ы', code: 'KeyS', ctrlKey: true }))).toBe('save');
    expect(shortcutFor(press({ key: 'й', code: 'KeyQ', ctrlKey: true }))).toBeNull();
    // Not a letter: the key code of another layout must not trigger it
    expect(shortcutFor(press({ key: ';', code: 'KeyZ', ctrlKey: true }))).toBeNull();
  });

  it.each([
    '<input />',
    '<textarea></textarea>',
    '<select></select>',
    '<div contenteditable="true"><b>x</b></div>',
  ])('leaves undo and redo to a field (%s), save stays the editor’s', (html) => {
    const target = field(html);
    const inner = target.querySelector('b') ?? target;

    expect(shortcutFor(press({ key: 'z', ctrlKey: true }, inner))).toBeNull();
    expect(shortcutFor(press({ key: 'z', ctrlKey: true, shiftKey: true }, inner))).toBeNull();
    expect(shortcutFor(press({ key: 's', ctrlKey: true }, inner))).toBe('save');
  });

  it('does not take contenteditable="false" for a field', () => {
    const target = field('<div contenteditable="false"></div>');

    expect(shortcutFor(press({ key: 'z', ctrlKey: true }, target))).toBe('undo');
  });

  describe('under an overlay', () => {
    const covers = [
      '<div role="dialog"><button></button></div>',
      '<div aria-modal="true"><button></button></div>',
      '<div aria-hidden="true"></div>',
      '<div inert></div>',
    ];
    const added: Element[] = [];

    afterEach(() => {
      added.splice(0).forEach((element) => element.remove());
    });

    const open = (html: string) => {
      const host = document.createElement('div');

      host.innerHTML = html;
      const element = host.firstElementChild as Element;

      document.body.append(element);
      added.push(element);

      return element;
    };

    const outside = () => {
      const button = document.createElement('button');

      document.body.append(button);
      added.push(button);

      return button;
    };

    it.each(covers)(
      'leaves undo and redo alone wherever the focus is (%s), save stays the editor’s',
      (html) => {
        const cover = open(html);
        const targets = [cover.querySelector('button') ?? cover, document.body, outside()];

        for (const target of targets) {
          expect(shortcutFor(press({ key: 'z', ctrlKey: true }, target))).toBeNull();
          expect(shortcutFor(press({ key: 'z', metaKey: true }, target))).toBeNull();
          expect(
            shortcutFor(press({ key: 'z', ctrlKey: true, shiftKey: true }, target)),
          ).toBeNull();
          expect(shortcutFor(press({ key: 's', ctrlKey: true }, target))).toBe('save');
          expect(shortcutFor(press({ key: 's', metaKey: true }, target))).toBe('save');
        }
      },
    );

    it('keeps undo and redo when the overlay is gone, and for a decorative aria-hidden inside the page', () => {
      const root = open('<div><svg aria-hidden="true"></svg><span role="dialog"></span></div>');

      root.querySelector('[role="dialog"]')?.remove();
      expect(shortcutFor(press({ key: 'z', ctrlKey: true }, outside()))).toBe('undo');
      expect(shortcutFor(press({ key: 'z', ctrlKey: true, shiftKey: true }, outside()))).toBe(
        'redo',
      );
    });
  });

  describe('select all', () => {
    it('is Ctrl or Cmd+A outside a field, in a Latin layout and by the physical key', () => {
      expect(shortcutFor(press({ key: 'a', ctrlKey: true }))).toBe('selectAll');
      expect(shortcutFor(press({ key: 'A', metaKey: true }))).toBe('selectAll');
      expect(shortcutFor(press({ key: 'ф', code: 'KeyA', ctrlKey: true }))).toBe('selectAll');
      expect(shortcutFor(press({ key: 'і', code: 'KeyS', ctrlKey: true }))).toBe('save');
    });

    it('is not A without Ctrl or Cmd, with Shift or Alt', () => {
      expect(shortcutFor(press({ key: 'a' }))).toBeNull();
      expect(shortcutFor(press({ key: 'a', ctrlKey: true, shiftKey: true }))).toBeNull();
      expect(shortcutFor(press({ key: 'a', ctrlKey: true, altKey: true }))).toBeNull();
    });

    it.each(['<input />', '<textarea></textarea>', '<div contenteditable="true"></div>'])(
      'leaves the text of a field (%s) to the system',
      (html) => {
        expect(shortcutFor(press({ key: 'a', ctrlKey: true }, field(html)))).toBeNull();
        expect(
          shortcutFor(press({ key: 'ф', code: 'KeyA', metaKey: true }, field(html))),
        ).toBeNull();
      },
    );
  });

  describe('redo with Ctrl+Y', () => {
    it('is Ctrl+Y on any platform, also by the physical key; Cmd+Y is not redo', () => {
      expect(shortcutFor(press({ key: 'y', ctrlKey: true }))).toBe('redo');
      expect(shortcutFor(press({ key: 'н', code: 'KeyY', ctrlKey: true }))).toBe('redo');
      expect(shortcutFor(press({ key: 'y', metaKey: true }))).toBeNull();
      expect(shortcutFor(press({ key: 'y', ctrlKey: true, shiftKey: true }))).toBeNull();
      expect(shortcutFor(press({ key: 'y', ctrlKey: true, altKey: true }))).toBeNull();
      expect(shortcutFor(press({ key: 'y' }))).toBeNull();
    });

    it('leaves Ctrl+Y to a field', () => {
      expect(shortcutFor(press({ key: 'y', ctrlKey: true }, field('<input />')))).toBeNull();
    });

    it('keeps Ctrl and Cmd+Shift+Z', () => {
      expect(shortcutFor(press({ key: 'Z', metaKey: true, shiftKey: true }))).toBe('redo');
      expect(shortcutFor(press({ key: 'Z', ctrlKey: true, shiftKey: true }))).toBe('redo');
    });
  });

  describe('zoom keys', () => {
    it('Ctrl or Cmd with = or + zooms in, read by the physical key and by the sign', () => {
      expect(shortcutFor(press({ key: '=', code: 'Equal', ctrlKey: true }))).toBe('zoomIn');
      expect(shortcutFor(press({ key: '=', code: 'Equal', metaKey: true }))).toBe('zoomIn');
      expect(shortcutFor(press({ key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }))).toBe(
        'zoomIn',
      );
      // A layout whose letters are not Latin: the key does not say '='
      expect(shortcutFor(press({ key: 'ё', code: 'Equal', ctrlKey: true }))).toBe('zoomIn');
      expect(shortcutFor(press({ key: '+', code: 'NumpadAdd', ctrlKey: true }))).toBe('zoomIn');
      // A layout with + on another key (German)
      expect(shortcutFor(press({ key: '+', code: 'BracketRight', ctrlKey: true }))).toBe('zoomIn');
    });

    it('Ctrl or Cmd with the minus zooms out', () => {
      expect(shortcutFor(press({ key: '-', code: 'Minus', ctrlKey: true }))).toBe('zoomOut');
      expect(shortcutFor(press({ key: '-', code: 'Minus', metaKey: true }))).toBe('zoomOut');
      expect(shortcutFor(press({ key: 'ё', code: 'Minus', ctrlKey: true }))).toBe('zoomOut');
      expect(shortcutFor(press({ key: '-', code: 'NumpadSubtract', ctrlKey: true }))).toBe(
        'zoomOut',
      );
    });

    it('Ctrl or Cmd+0 goes back to 100%, Shift+1 fits the sheet', () => {
      expect(shortcutFor(press({ key: '0', code: 'Digit0', ctrlKey: true }))).toBe('zoomReset');
      expect(shortcutFor(press({ key: '0', code: 'Digit0', metaKey: true }))).toBe('zoomReset');
      expect(shortcutFor(press({ key: '0', code: 'Numpad0', ctrlKey: true }))).toBe('zoomReset');
      expect(shortcutFor(press({ key: '!', code: 'Digit1', shiftKey: true }))).toBe('zoomFit');
      // A layout where Shift+1 is not '!'
      expect(shortcutFor(press({ key: '1', code: 'Digit1', shiftKey: true }))).toBe('zoomFit');
    });

    it('does not take the keys without their modifier, or with another', () => {
      expect(shortcutFor(press({ key: '=', code: 'Equal' }))).toBeNull();
      expect(shortcutFor(press({ key: '-', code: 'Minus' }))).toBeNull();
      expect(shortcutFor(press({ key: '0', code: 'Digit0' }))).toBeNull();
      expect(shortcutFor(press({ key: '1', code: 'Digit1' }))).toBeNull();
      expect(
        shortcutFor(press({ key: '0', code: 'Digit0', ctrlKey: true, shiftKey: true })),
      ).toBeNull();
      expect(
        shortcutFor(press({ key: '!', code: 'Digit1', shiftKey: true, ctrlKey: true })),
      ).toBeNull();
      expect(
        shortcutFor(press({ key: '!', code: 'Digit1', shiftKey: true, metaKey: true })),
      ).toBeNull();
      expect(
        shortcutFor(press({ key: '!', code: 'Digit1', shiftKey: true, altKey: true })),
      ).toBeNull();
      expect(
        shortcutFor(press({ key: '=', code: 'Equal', ctrlKey: true, altKey: true })),
      ).toBeNull();
      expect(shortcutFor(press({ key: '2', code: 'Digit2', ctrlKey: true }))).toBeNull();
    });

    it('leaves the keys to a field (it types them)', () => {
      const input = field('<input />');

      expect(shortcutFor(press({ key: '=', code: 'Equal', ctrlKey: true }, input))).toBeNull();
      expect(shortcutFor(press({ key: '-', code: 'Minus', ctrlKey: true }, input))).toBeNull();
      expect(shortcutFor(press({ key: '0', code: 'Digit0', ctrlKey: true }, input))).toBeNull();
      expect(shortcutFor(press({ key: '!', code: 'Digit1', shiftKey: true }, input))).toBeNull();
    });
  });

  describe('under an overlay', () => {
    const added: Element[] = [];

    afterEach(() => {
      added.splice(0).forEach((element) => element.remove());
    });

    it('select all and zoom are not the sheet’s while a dialog is open', () => {
      const dialog = document.createElement('div');

      dialog.setAttribute('role', 'dialog');
      document.body.append(dialog);
      added.push(dialog);
      expect(shortcutFor(press({ key: 'a', ctrlKey: true }))).toBeNull();
      expect(shortcutFor(press({ key: 'y', ctrlKey: true }))).toBeNull();
      expect(shortcutFor(press({ key: '=', code: 'Equal', ctrlKey: true }))).toBeNull();
      expect(shortcutFor(press({ key: '-', code: 'Minus', ctrlKey: true }))).toBeNull();
      expect(shortcutFor(press({ key: '0', code: 'Digit0', ctrlKey: true }))).toBeNull();
      expect(shortcutFor(press({ key: '!', code: 'Digit1', shiftKey: true }))).toBeNull();
      expect(shortcutFor(press({ key: 's', ctrlKey: true }))).toBe('save');
    });
  });
});

describe('useEditorShortcuts', () => {
  afterEach(cleanup);

  const createHandlers = () => ({
    undo: vi.fn(),
    redo: vi.fn(),
    save: vi.fn(),
    selectAll: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    zoomReset: vi.fn(),
    zoomFit: vi.fn(),
  });
  const key = (init: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

    window.dispatchEvent(event);

    return event;
  };

  it('calls the handler of the key and cancels its default action', () => {
    const handlers = createHandlers();

    renderHook(() => useEditorShortcuts(handlers));
    const event = key({ key: 'z', ctrlKey: true });

    expect(handlers.undo).toHaveBeenCalledTimes(1);
    expect(handlers.redo).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it.each([
    ['a', { key: 'a', ctrlKey: true }, 'selectAll'],
    ['y', { key: 'y', ctrlKey: true }, 'redo'],
    ['=', { key: '=', code: 'Equal', metaKey: true }, 'zoomIn'],
    ['-', { key: '-', code: 'Minus', ctrlKey: true }, 'zoomOut'],
    ['0', { key: '0', code: 'Digit0', ctrlKey: true }, 'zoomReset'],
    ['Shift+1', { key: '!', code: 'Digit1', shiftKey: true }, 'zoomFit'],
  ] as const)(
    '"%s" calls its handler once and cancels the page’s own action',
    (_name, init, action) => {
      const handlers = createHandlers();

      renderHook(() => useEditorShortcuts(handlers));
      const event = key(init);

      expect(event.defaultPrevented).toBe(true);

      for (const [name, handler] of Object.entries(handlers)) {
        expect(handler).toHaveBeenCalledTimes(name === action ? 1 : 0);
      }
    },
  );

  it('does not cancel select-all in a field, nor take Shift+1 there', () => {
    const handlers = createHandlers();

    renderHook(() => useEditorShortcuts(handlers));
    const input = field('<input />') as HTMLInputElement;

    for (const init of [
      { key: 'a', ctrlKey: true },
      { key: '!', code: 'Digit1', shiftKey: true },
    ]) {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }

    expect(handlers.selectAll).not.toHaveBeenCalled();
    expect(handlers.zoomFit).not.toHaveBeenCalled();
  });

  describe('the page’s own zoom keys are cancelled everywhere in the editor, the sheet is moved only outside fields and dialogs', () => {
    const zoomKeys = [
      ['"Ctrl+="', { key: '=', code: 'Equal', ctrlKey: true }],
      ['"Cmd+Shift+=" (the "+" key)', { key: '+', code: 'Equal', metaKey: true, shiftKey: true }],
      ['"+" on the keypad with Ctrl', { key: '+', code: 'NumpadAdd', ctrlKey: true }],
      ['"Ctrl+-"', { key: '-', code: 'Minus', ctrlKey: true }],
      ['"-" on the keypad with Cmd', { key: '-', code: 'NumpadSubtract', metaKey: true }],
      ['"Ctrl+0"', { key: '0', code: 'Digit0', ctrlKey: true }],
      ['"0" on the keypad with Cmd', { key: '0', code: 'Numpad0', metaKey: true }],
    ] as const;
    const noneCalled = (handlers: ReturnType<typeof createHandlers>) =>
      Object.values(handlers).forEach((handler) => expect(handler).not.toHaveBeenCalled());

    it.each(zoomKeys)('in a field: %s', (_label, init) => {
      const handlers = createHandlers();

      renderHook(() => useEditorShortcuts(handlers));
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

      (field('<input />') as HTMLInputElement).dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      noneCalled(handlers);
    });

    it.each(zoomKeys)('under a dialog: %s', (_label, init) => {
      const handlers = createHandlers();

      renderHook(() => useEditorShortcuts(handlers));
      const dialog = field('<div role="dialog"><button></button></div>');

      try {
        expect(key(init).defaultPrevented).toBe(true);
        noneCalled(handlers);
      } finally {
        dialog.remove();
      }
    });

    it('still leaves Ctrl+Shift+0 and Alt+= alone', () => {
      const handlers = createHandlers();

      renderHook(() => useEditorShortcuts(handlers));
      expect(
        key({ key: '0', code: 'Digit0', ctrlKey: true, shiftKey: true }).defaultPrevented,
      ).toBe(false);
      expect(key({ key: '=', code: 'Equal', ctrlKey: true, altKey: true }).defaultPrevented).toBe(
        false,
      );
    });

    it('Shift+1 in a field or under a dialog is plain typing', () => {
      const handlers = createHandlers();

      renderHook(() => useEditorShortcuts(handlers));
      const dialog = field('<div role="dialog"></div>');

      try {
        expect(key({ key: '!', code: 'Digit1', shiftKey: true }).defaultPrevented).toBe(false);
      } finally {
        dialog.remove();
      }
    });
  });

  describe('the browser’s own undo and redo under a modal window', () => {
    const covers = [
      '<div role="dialog"><button></button></div>',
      '<div aria-modal="true"><button></button></div>',
      '<div aria-hidden="true"><button></button></div>',
      '<div inert><button></button></div>',
    ];
    const history = [
      { key: 'z', ctrlKey: true },
      { key: 'z', metaKey: true },
      { key: 'Z', ctrlKey: true, shiftKey: true },
      { key: 'Z', metaKey: true, shiftKey: true },
      { key: 'y', ctrlKey: true },
      { key: 'я', code: 'KeyZ', ctrlKey: true },
      { key: 'Я', code: 'KeyZ', metaKey: true, shiftKey: true },
      { key: 'н', code: 'KeyY', ctrlKey: true },
    ];
    const mount = (html: string) => {
      const host = document.createElement('div');

      host.innerHTML = html;
      const element = host.firstElementChild as Element;

      document.body.append(element);

      return element;
    };

    const dispatchOn = (target: Element, init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

      target.dispatchEvent(event);

      return event;
    };

    it.each(covers)('is cancelled when the focus is on a button (%s)', (html) => {
      const handlers = createHandlers();

      renderHook(() => useEditorShortcuts(handlers));
      const cover = mount(html);

      try {
        const button = cover.querySelector('button') as Element;

        for (const init of history) {
          expect(dispatchOn(button, init).defaultPrevented).toBe(true);
          expect(dispatchOn(document.body, init).defaultPrevented).toBe(true);
        }

        expect(handlers.undo).not.toHaveBeenCalled();
        expect(handlers.redo).not.toHaveBeenCalled();
      } finally {
        cover.remove();
      }
    });

    it.each(covers)('is left to a field inside the window (%s)', (html) => {
      const handlers = createHandlers();

      renderHook(() => useEditorShortcuts(handlers));
      const cover = mount(html);

      try {
        const input = document.createElement('input');

        cover.append(input);

        for (const init of history) {
          expect(dispatchOn(input, init).defaultPrevented).toBe(false);
        }
      } finally {
        cover.remove();
      }
    });

    it('is not cancelled without a window: undo and redo of the sheet run as before', () => {
      const handlers = createHandlers();

      renderHook(() => useEditorShortcuts(handlers));
      expect(key({ key: 'z', ctrlKey: true }).defaultPrevented).toBe(true);
      expect(handlers.undo).toHaveBeenCalledTimes(1);
      expect(key({ key: 'y', ctrlKey: true }).defaultPrevented).toBe(true);
      expect(handlers.redo).toHaveBeenCalledTimes(1);
      expect(dispatchOn(field('<input />'), { key: 'z', ctrlKey: true }).defaultPrevented).toBe(
        false,
      );
    });

    it('does not cancel the history keys the sheet does not take (Cmd+Y, Shift+Y) outside a field without a window', () => {
      const handlers = createHandlers();

      renderHook(() => useEditorShortcuts(handlers));
      const notTaken = [
        { key: 'y', metaKey: true },
        { key: 'Y', ctrlKey: true, shiftKey: true },
        { key: 'Y', metaKey: true, shiftKey: true },
        { key: 'н', code: 'KeyY', metaKey: true },
      ];

      for (const init of notTaken) {
        expect(key(init).defaultPrevented).toBe(false);
        expect(dispatchOn(document.body, init).defaultPrevented).toBe(false);
      }

      expect(handlers.undo).not.toHaveBeenCalled();
      expect(handlers.redo).not.toHaveBeenCalled();
      // Control: the same keys do reach the cancelling branch once a window is open
      const cover = mount('<div role="dialog"></div>');

      try {
        for (const init of notTaken) {
          expect(key(init).defaultPrevented).toBe(true);
        }
      } finally {
        cover.remove();
      }
    });

    it('does not cancel Alt+Z, plain Z or other letters under a window', () => {
      const handlers = createHandlers();

      renderHook(() => useEditorShortcuts(handlers));
      const cover = mount('<div role="dialog"></div>');

      try {
        expect(key({ key: 'z', ctrlKey: true, altKey: true }).defaultPrevented).toBe(false);
        expect(key({ key: 'z' }).defaultPrevented).toBe(false);
        expect(key({ key: 'q', ctrlKey: true }).defaultPrevented).toBe(false);
      } finally {
        cover.remove();
      }
    });

    it('leaves Save to the editor under a window', () => {
      const handlers = createHandlers();

      renderHook(() => useEditorShortcuts(handlers));
      const cover = mount('<div role="dialog"></div>');

      try {
        expect(key({ key: 's', ctrlKey: true }).defaultPrevented).toBe(true);
        expect(handlers.save).toHaveBeenCalledTimes(1);
      } finally {
        cover.remove();
      }
    });
  });

  it('leaves a key that is not the editor’s to the system', () => {
    const handlers = createHandlers();

    renderHook(() => useEditorShortcuts(handlers));
    const event = key({ key: 'q', ctrlKey: true });

    expect(event.defaultPrevented).toBe(false);
    expect(handlers.undo).not.toHaveBeenCalled();
    expect(handlers.save).not.toHaveBeenCalled();
  });

  it('calls the handlers of the latest draw, not of the first', () => {
    const first = createHandlers();
    const second = createHandlers();
    const { rerender } = renderHook(({ handlers }) => useEditorShortcuts(handlers), {
      initialProps: { handlers: first },
    });

    rerender({ handlers: second });
    key({ key: 's', metaKey: true });
    expect(first.save).not.toHaveBeenCalled();
    expect(second.save).toHaveBeenCalledTimes(1);
  });

  it('stops listening when the screen is gone', () => {
    const handlers = createHandlers();
    const { unmount } = renderHook(() => useEditorShortcuts(handlers));

    unmount();
    const event = key({ key: 's', ctrlKey: true });

    expect(handlers.save).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('useEditorShortcuts: native history aimed at another field', () => {
  const noop = () => undefined;
  const handlers = {
    undo: noop,
    redo: noop,
    save: noop,
    selectAll: noop,
    zoomIn: noop,
    zoomOut: noop,
    zoomReset: noop,
    zoomFit: noop,
  };

  function input() {
    const input = document.createElement('input');

    document.body.append(input);

    return input;
  }

  function beforeInput(target: Element, inputType: string): InputEvent {
    const event = new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: true });

    target.dispatchEvent(event);

    return event;
  }

  afterEach(() => {
    cleanup();
    document.body.replaceChildren();
  });

  it.each(['historyUndo', 'historyRedo'])(
    'cancels %s aimed at a field without the focus',
    (type) => {
      renderHook(() => useEditorShortcuts(handlers));
      const name = input();

      input().focus();
      expect(beforeInput(name, type).defaultPrevented).toBe(true);
    },
  );

  it.each(['historyUndo', 'historyRedo'])('leaves %s aimed at the focused field', (type) => {
    renderHook(() => useEditorShortcuts(handlers));
    const description = input();

    description.focus();
    expect(beforeInput(description, type).defaultPrevented).toBe(false);
  });

  it.each(['insertText', 'insertCompositionText'])('does not touch %s', (type) => {
    renderHook(() => useEditorShortcuts(handlers));
    const name = input();

    input().focus();
    expect(beforeInput(name, type).defaultPrevented).toBe(false);
  });

  it('stops listening when the screen is gone', () => {
    const { unmount } = renderHook(() => useEditorShortcuts(handlers));

    unmount();
    const name = input();

    input().focus();
    expect(beforeInput(name, 'historyUndo').defaultPrevented).toBe(false);
  });

  // A panel that stops the bubbling hides the event from a listener on the bubbling phase only
  function fieldsUnderStoppingParent() {
    const panel = document.createElement('div');

    panel.addEventListener('beforeinput', (event) => event.stopPropagation());
    const name = document.createElement('input');
    const description = document.createElement('input');

    panel.append(name, description);
    document.body.append(panel);
    description.focus();

    return name;
  }

  it.each(['historyUndo', 'historyRedo'])(
    'cancels %s aimed at another field under a parent that stops the bubbling',
    (type) => {
      renderHook(() => useEditorShortcuts(handlers));
      expect(beforeInput(fieldsUnderStoppingParent(), type).defaultPrevented).toBe(true);
    },
  );

  it('leaves no listener behind on the capture phase when the screen is gone', () => {
    const { unmount } = renderHook(() => useEditorShortcuts(handlers));

    unmount();
    expect(beforeInput(fieldsUnderStoppingParent(), 'historyUndo').defaultPrevented).toBe(false);
  });
});

describe('useEditorShortcuts: the contracts view has no sheet', () => {
  afterEach(cleanup);

  const key = (init: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

    window.dispatchEvent(event);

    return event;
  };

  it('an action without a handler is left to the system, one with a handler is taken', () => {
    const undo = vi.fn();
    const save = vi.fn();

    renderHook(() => useEditorShortcuts({ undo, save }));
    expect(key({ key: 'a', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(key({ key: '=', code: 'Equal', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(key({ key: '-', code: 'Minus', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(key({ key: '!', code: 'Digit1', shiftKey: true }).defaultPrevented).toBe(false);
    expect(undo).not.toHaveBeenCalled();
    expect(key({ key: 'z', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(key({ key: 's', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('with no handler at all every key is left alone', () => {
    renderHook(() => useEditorShortcuts({}));
    expect(key({ key: 'z', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(key({ key: 's', ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it('a handler set later is used: the hook reads the latest ones', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ handlers }) => useEditorShortcuts(handlers), {
      initialProps: { handlers: { undo: first } as Partial<Record<'undo', () => void>> },
    });

    rerender({ handlers: { undo: second } });
    key({ key: 'z', ctrlKey: true });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
