# UI components

Reasons behind `src/ui/components` and the shared guards of the app window that do not fit in a comment at the code.

## `Dialog`

- A word wider than the window wraps (`break-words`, not `break-all`: ordinary words do not break). A window taller
  than the screen scrolls as a whole; `shrink-0` keeps the column from shrinking its content instead.
- The scrolled body: a padding with the same negative margin makes room for the focus ring inside the scroll without
  moving the content. `shrink!` beats `*:shrink-0` of the panel; `min-h` leaves room for one card.
- A window opened from an item of a `Select` opens when the list is already closed and the focus is on the body, so the
  trigger of the list is remembered while the focus is still on the item. The trigger points at the list through
  `aria-controls` only while the list is open, so it has to be looked up at that moment (`selectTriggerOf`).
- Without a Radix `Trigger` there is nowhere for Radix to return the focus (its `triggerRef` is empty) and the focus
  goes to the body. `useDialogFocus` remembers the opener and returns the focus to it.
- The inline window is a plain `div` with the same role and labels: `Radix.Content` always wraps its content in a
  `FocusScope` with `loop` and puts focus guards at the edges of the body, even with `modal=false`.

## `Textarea` that grows

The height is given by an invisible copy of the text (`::after` of the wrapper) and the field lies over it. This works
without `field-sizing`, which the WebKit of old macOS does not have, and without reading sizes.

- Type, padding, border and wrapping of the copy are those of the field.
- `w-0 min-w-full` keeps the copy from widening a table column. A trailing space keeps the height of an empty last
  line.
- A field with `overflow-hidden` gives the grid a zero width, hence `min-w-41`: 164px, the width of a single-line
  field, so a table column in a narrow window stays as it was.
- The field is out of the flow and the wrapper has `contain: layout` for the response time: else typing lays out the
  table again, 3 ms more than in a single-line field. A WebKit that does not know `contain` looks the same.

## Forced colours (Windows high contrast)

The system removes backgrounds and shadows and repaints borders, so a choice shown by a fill has to be restored.

- `ListItem`, `SegmentedControl`, `Select`: without `forced-color-adjust: none` the text gets a window-coloured
  backplate and cannot be read on the fill. `!` beats the hover rules.
- `SegmentedControl`: a disabled chosen segment has no fill and a border along its edge; it takes no focus, so the
  outline is free.
- `Switch`: the system paints the track and the thumb as the window background, so system colours bring them back. The
  frame is an inward outline of `::before`, so nothing moves or shrinks.
- `RadioCard`: the choice shows as a 2px border and a dot, with 1px less padding so the content does not move. A shadow
  would be removed by the system.
- `Notice`: red and yellow look the same, so the red bar always gets its own mark.

## One held key, one action

`useHeldKeyGuard` (`src/features/app-context/held-keys.ts`), used by the project screen and the contracts view. A held
Enter or space acts only on the element that had the focus when the key went down.

- The element is compared, not `focusin`: React gives the focus back to the same button by itself when it reorders
  rows.
- The listeners are on the document in the capture phase: the notice, the path and the popup lists lie outside the view,
  and a foreign auto-repeat is stopped before it reaches React and Radix.
- A space presses a button on release: with no repeat on the new element there is no click there either.
- The rule stays while somebody holds it, and after the last holder leaves with a key down, until the release. A new
  press after leaving the screen means the page never got the release.
