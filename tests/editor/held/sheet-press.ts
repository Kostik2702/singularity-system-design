// SSD-952 (tester): a mouse over a page with a sheet and controls beside it, the events in the order a browser sends them.
// A second button of the same mouse gives no `pointerdown` and its release no `pointerup`: a move with other `buttons`.
type Place = 'node' | 'pane' | 'header' | 'list' | 'inspector' | 'window';
const BITS = { left: 1, right: 2, middle: 4 } as const;

type Button = keyof typeof BITS;

export function mountMouse() {
  document.body.innerHTML = `<button id="header"></button><aside><button id="list"></button></aside>
    <div class="react-flow"><div id="pane"></div><div class="react-flow__node"><i id="node"></i></div></div>
    <div data-keeps-schema><button id="inspector"></button></div>
    <div role="dialog"><button id="window"></button></div>`;
  let buttons = 0;
  let at: Place = 'node';
  const send = (type: string) => {
    const init = { bubbles: true, buttons, pointerId: 1 };

    document
      .getElementById(at)!
      .dispatchEvent(
        type.startsWith('pointer') ? new PointerEvent(type, init) : new MouseEvent(type, init),
      );
  };

  const later = () => new Promise<void>((done) => setTimeout(done, 1));

  return {
    held: () => buttons !== 0,
    async down(place: Place, button: Button = 'left') {
      const first = buttons === 0;

      at = place;
      buttons |= BITS[button];
      send(first ? 'pointerdown' : 'pointermove');
      send('mousedown');
      // the task of the press is over: a key comes later
      await later();
    },
    move(place: Place = at) {
      at = place;
      send('pointermove');
    },
    /** `drop`: what the gesture puts into the schema, between the two events of the release. */
    async up({ drop, button = 'left' }: { drop?: (() => void) | undefined; button?: Button } = {}) {
      buttons &= ~BITS[button];
      send(buttons === 0 ? 'pointerup' : 'pointermove');
      drop?.();
      send('mouseup');
      await later();
    },
    /** The release never reaches the page. */
    lose: () => {
      buttons = 0;
    },
  };
}

export type Mouse = ReturnType<typeof mountMouse>;
