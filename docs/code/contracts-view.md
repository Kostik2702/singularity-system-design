# Contracts view

## `rowKeyOf` (`src/features/contracts/records.ts`): the key of a list row

A key names a row of one connection.

- A row with its own id has the key `edge/id`.
- A row without an id has the key `edge#index`. Its contract id is only the synthetic `#N`, which
  may equal the real id of another row. Right after the connection id such a key has `#`, and a key
  of a row with an id always has `/`. So two keys of one connection never collide, whatever the ids
  are.
- A repeated id: the second and later records with the same id (`duplicate_id`) also go by index.
  Otherwise they would get the same `edge/id` as the first. The first one keeps `edge/id`, and
  navigation by `edge/id` opens exactly it.

Rows without an id exist only in the list of one connection, because a chain is built from messages
that have an id. So keys of different connections never need to be compared.

## `returnToList` (`src/features/contracts/focus/return-to-list.ts`): back to the list

The remembered row goes back to the place where it stood. If the focus target is not visible, the
list moves just enough to show it.

The neighbouring rows get their real height only after the scroll, and WebKit does not keep the
place by itself. So the correction is repeated frame by frame until the reader takes hold of the
list. The function returns a function that stops it.

After a removal the removed row (`target.key`) does not count: its key may go to a second record
with the same id. A key of the form `edge#index` shifts after a removal, so such a row is found by
its order. Other rows are found by their key.
