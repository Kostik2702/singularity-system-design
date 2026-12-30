# How schemas and contracts are read and changed

The code is in `src/model`. The format of the contracts and of their file is described in
`docs/contracts/architecture.md` (sections 3.1 and 3.2); this note keeps what the code relies on.

## Reading a schema file

- The CSP of the window forbids eval. The JIT object parser of zod probes `new Function` on first
  use, and a strict CSP reports that caught probe as a violation. Objects of `zod/mini` do not use
  that parser; `z.config({ jitless: true })` stays as a guard and must run before the first schema is
  built. The mini build has no texts of its own, so the English ones are set there too.
- Every object is "loose": unknown keys survive parsing at every level, for files of a newer version.
  The known keys of each object are listed in the order the serializer writes them.
- Zod 4 drops a `__proto__` key from `z.record` and from the unknown fields of a loose object, so it
  would vanish on open and save. In the raw value after `JSON.parse` it is an ordinary own property:
  the whole raw file is walked (own keys only, iteratively, as nesting depth is not ours to limit)
  and such a key is refused. The contracts file forbids it for the same reason.
- `RESERVED_IDS` are no ids anywhere in the format. `z.record` silently drops a `__proto__` key, so a
  layout entry under that id would be lost on load. `constructor` and `prototype` are refused by the
  `applyPatches` of Immer in a patch path, so undo and redo of a layout edit under such an id would
  fail. The parser rejects them and the operations refuse to create them.
- Layout maps are plain objects keyed by the id of the element, so an id like `toString` must not
  resolve to a member of `Object.prototype`: every read goes through `Object.hasOwn`.
- An invalid `contractCount` of an edge is read as absent; the parsed edge looks like one that never
  had it.
- The parser accepts an edge of a node that takes no edges (a note), but the sheet cannot draw it.
  `dropNoteEdges` removes such edges of a file edited by hand, with their layout entries. A type the
  registry does not know is kept.

## Order of remarks

The walk for reserved keys takes keys from the end of its stack, so the remarks come out in the
order of the document.

The operations on a schema run their checks before the first write, so a thrown `ModelError` leaves
the draft untouched, and the order of the checks decides which error the user gets:

- `addEdge`: `invalid_id`, `duplicate_id`, `unknown_node` (from, then to), `note_edge`. A missing
  node is reported as missing before its type is looked at.
- `setEdgeWaypoints`: the edge is found, then the first bad point in the order of the list.
- `moveNodes`: move by move in the order of the list; the first failing move decides the error.

The chain check of a selection gives the first reason why two edges are no chain, in a fixed order.
`selfLoop` goes right after `notAsync`: a loop edge always trips an earlier reason as well (it
shares its node with the other edge), so at the end of the list it could never be named.

## Entry points of the contracts code

- `contracts/light.ts` is what the first load needs: types, keys, envelope, file format, counters,
  selection. The store, the storage and the inspector take only this.
- `contracts/index.ts` is `light` plus operations, queue, chain and required keys. The contracts
  view, the export, the lazy chunks of the session and the tests take it.
- `contracts/forms` has the Zod schemas of the forms, reading, description and flow. Only the
  contracts view, the operations and the export take it; the schema view and the sheet do not.

The layers are kept apart because without `sideEffects: false` the bundler puts into the first
bundle everything a static edge reaches, even a value nobody uses.

## Reading contracts

The file layer sees the contracts of an edge as any elements (`ContractEnvelopeSchema`): a contract
never stops the file from being read. The full check of a form is lazy, in `readContract`.

A contract of an unknown form and a damaged one come back as the very object that was passed in, so
the writer can put it back with the same values. In `readEdgeContracts` the second and further
repeats of an id inside one edge are `duplicate_id`. A part whose keys are all optional would take
the mark of an exact number for an empty part, so such a number in the place of a part makes the
contract damaged.

Records of the document are never changed in place (an edit of the store gives new objects), so the
result of reading is cached by the record itself: an edit of one record of a big edge reads that one
again and takes the others from the cache.

Every object of a form is loose, like the rest of the format. The enumerations of the forms (HTTP
method, gRPC call and status, data operation) and the types of fields are plain strings: a value
from a newer version must not turn the whole contract into an unknown form.

`describeContract` derives everything a row of the list needs; nothing of it is stored. The row is
described again on every key press in the form while a big example does not change with it, so the
verdict on a long text is kept by the text itself (a map compares strings by content), the oldest
one leaving first. A short text is parsed again, which costs less than keeping it.

## Required keys

`required.ts` lists the keys a form or a part cannot do without: a contract without one of them is
read as unknown. `setContractValue` writes `''` into such a key instead of deleting it, so the
contract stays readable and is described as not filled in. `id` and `form` are left out: they are
never written through `setContractValue`. A required key whose type takes no `''` (an enumeration or
an object) cannot be cleared. The sets equal the Zod schemas of `forms/**` (`required.test.ts`);
`required.ts` does not import those, so the light entry point stays light.

## Operations on contracts

Each operation of `contracts/ops/*.ts` is the body of an Immer recipe over the draft of the contracts document:
`produce(doc, (d) => op(d, graph, args))`. The schema (`graph`) is only read. All checks run before
the first write, so a `ModelError` leaves the draft untouched; a plain object works too. The ids
come from the caller.

A message of a queue exists as copies. A change of its shared content, of its name or of its channel
is written to every copy of the group found before the change, inside the same recipe. The copies of
a group are equal in data, but the ids of their parts may differ: a part is found in the copy that
is edited, by its id or, for a repeat of an id, by its place (`part-step.ts`), and the other copies
get the change at the same position of the list. So a path with part ids is turned into indexes of
the edited copy before it is used on the others.

`setContractValue`: `''` or `undefined` removes an optional key (the text is not trimmed). The last
step of the path is a key other than `id`; `form` is never written. A block or an object on the way
that does not exist yet is created. An object that loses a key is replaced by a copy without it, so
that the reverse patch restores the order of the keys.

`joinQueueMessage`: a message of a queue without content of its own takes the content of the first
copy that has any among the messages with the same channel and name. Nothing is joined when it has
content of its own (the warning stays, nothing is overwritten), when there is no such message, when
it has no name (it is in no group) or is no message of a queue. With a `path` (the name or the
channel) the message is changed first, in the same step, and every copy of the message it has become
takes the content, each with its own role and responsibility; without a path only this record does.

`attachQueueMessage` adds to an edge a new message with the content of a message of the same queue on
another edge. The direction follows the role and the arrow of the edge; the responsibility stays
empty, as it belongs to the participant.

`duplicateContract` puts a copy right after the source. The copy of a queue message is a new message
of the queue, so its name gets a suffix, and a number when the queue already has that name in the
channel.

`reverseEdgeContracts` turns every contract of an edge with the arrow: `responsibility.from` and
`to` swap, a WebSocket also swaps `message.direction` and `replies[].direction`, an Async message its
`direction`. Nothing else is written, so the shared content of a queue message and the role of a
copy (the direction against the swapped ends) stay. An entry of a form the app does not know, or
without a string `form`, refuses the whole step: its direction is unknown, and the rest would turn
the edge half way. A damaged contract of a known form is not refused: the keys that are there turn
and a value that is not a direction stays. The keys of `responsibility` are renamed in place, so a
second reversal gives the first text back.

## Queue messages

A message of a queue is an `async` contract on an edge with exactly one end at a node of type Queue.
The type of the edge does not matter: the message stays a member after the edge becomes HTTP. It
publishes when it goes towards the queue end and reads when it goes away from it.

A message is shared by its name. Without one (empty, blank or absent) it is still a message of the
queue but belongs to no group and is edited on its own. The shared content is every key but the own
ones (`QUEUE_OWN_KEYS`). Contents are compared through `canonical`: the order of keys does not
count, the order of arrays does, and the id of an item of an array is left out, as it names a part
inside one copy and says nothing about the data. `required: false` is not a missing key, an empty
list is not a missing block, a text is exact.

`queueMessages` gives groups sorted by name, then channel (code points), then first copy. A group is
the copies of one name and channel with equal shared content; a key with several contents gives
several groups, all marked `hasConflict`.

`duplicateMessageIds` marks the messages of one edge that share name, channel and direction. It is a
warning of the edge, so the warnings of one contract cannot raise it. The answer is the places of
the records in the list, as an id may repeat on an edge.

`chainMessages` gives the messages that one of two edges publishes and the other one reads, matched
by channel and name. Messages without a name, those present on one edge only, published by both or
read by both, and those of other edges of the queue are left out. A participant may publish and
read through one edge, so one key can give two items. `conflicts` counts the keys both edges have,
in any roles, with different shared content, so it may count messages that are not items.

## Numbers beyond JavaScript precision

A number of a project file that the app would write differently (`12345678901234567890`, `1e400`,
`-0`) is read as a mark: a plain object with its text, so that immer, history and `structuredClone`
keep it. The NUL in the key of the mark can only be spelled `\u0000` in JSON, and a file that has
this key of its own is refused. The key is no id either, and it is left out of the paths shown to
the user. `keepExactNumbers` puts the marks back into the parsed data, and `unmarkExactNumbers`
writes each of them as its number.
