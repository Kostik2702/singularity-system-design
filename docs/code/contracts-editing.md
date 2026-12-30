# Editing a contract

How the edit mode of the contracts view (`src/features/contracts`) gets typed text into the model.
What the user sees is described in `docs/contracts/ux.md`.

## Queue message name and channel: `CommitField`, `useCommitField`

The value is not written on each keystroke. It lives in the draft of the field and goes to the model
as one command when the user leaves the field: Tab, Enter or a click elsewhere.

A message shared by several connections of a queue asks first: "Rename the message on N connections?"
with "Rename" (Enter) and "Revert" (Esc). Leaving the open question means "Revert", and the click or
the focus move still happens. After an answer the focus returns to the field: "Revert" selects the
value, "Rename" puts the caret at the end.

The field can disappear without a blur: a new selection, unmounting of the view, Ctrl+S, closing the
window. A message of one connection is committed. A shared one loses the draft on leaving, as with
"Revert", and asks the question on saving.

A change of the model value from elsewhere (undo, an edit of another copy) replaces the draft and
closes the question.

## Other text of a queue message: `useFieldText`

The other text fields of a queue message also keep a draft, without a question. It is written when
the field is left or disappears, and by the draft flushers. The message is matched against other
messages of the queue at that moment, not on each keystroke. Fields of other contracts write on each
keystroke.

Before "Delete", "Move up" and "Move down" the lists call `settleDrafts`: every draft goes to its own
row while the field still stands on it, and the field forgets it. After the list shifts, the same
field may show a neighbour with the same value. A kept draft would stay on screen and then be written
to the neighbour or to the deleted row.

## Flushing drafts: `draft-flush.ts`

Ctrl/Cmd+S and page unload are caught on the window in the capture phase, so the drafts are written
before the editor saves the model.

While the window close question is open, drafts are held. Leaving a field must not open the rename
question then, otherwise "Cancel" would revert the typed text. A held draft of a shared message is
lost only together with the closed window.

## Re-rendering while typing: `EditorHost`, `edit-fields`, `field-block`

Typing must stay fast on large contracts, so a keystroke re-renders only what shows the changed value.

- Commands and `t` stay the same while the contract and the language do. The data is new on each edit.
- `EditorHost` puts the new data into the source during render, so an input gets its value in the
  same pass and keeps the caret. It notifies subscribers after commit.
- A field wrapper takes its part of the data with `useEditSelect`, which keeps the previous value
  while `isSameValue` says the content is the same.
- Field views are memoised by value (`memoByValue`). `fieldRows` keeps the cells of unchanged rows,
  so the table skips them.
