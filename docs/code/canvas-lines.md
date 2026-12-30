# How a line is drawn

The lines of the sheet: the route of an edge, the way round the nodes, the lanes of parallel edges,
the bends a user puts in and how they are dragged. The code is in `src/canvas`.

## Lines with bends (`orthogonalPath`)

The line goes from the handle `source` through every point of `waypoints` to the handle `target`,
in the order of the list. The points are absolute coordinates of the sheet and stay where they are
when a node moves. All segments are horizontal or vertical. The line has to

- leave the source handle straight out of its side and enter the target handle straight into its
  side, from outside, so the arrow always points into the node;
- keep out of the body of either node (the node behind a handle is known from the handle: nodes
  have one size, `NODE_HANDLES`);
- never turn back on itself: no two legs run along one line in opposite directions and no stretch
  is drawn twice, so a bend beside the straight way between the nodes is a detour, not a dead-end
  branch.

The line is first drawn the plain way (`directRoute`), and that line stays whenever it keeps the
rules, so a line that has always been right is drawn as it always was. Only a line that breaks them
is looked for again (`routed`). The order of the tries is the order of preference:

1. The shortest line that keeps the rules, then the one with the fewest corners, along the lines
   through the bends and the handles, `STANDOFF` beside the bends and outside the nodes and halfway
   between the nodes. A bend may then lie on a straight run.
2. The same on the larger grid with lanes.
3. When the searches run out of their steps before they have a line that does not run over itself,
   the first way they found is drawn. It keeps out of the nodes, but a stretch of it may be drawn
   twice. It is never a line through a node.
4. A line with no such way, because a handle ring is in the way (nodes closer than a ring, a bend
   inside a ring), is looked for with nothing in the way (`withoutRings`). When that goes through
   the body of a node, it is looked for again with only the bodies of the nodes in the way, with
   the steps one line has left: it goes round both of them, with as many corners as it takes. The
   first way found stays when the new one runs over itself, as a line through a node is worse.
5. Only a line with no way even then (a bend inside a node, nodes on top of each other, a handle
   that faces into the other node) is drawn through the node: the way found with nothing in the
   way, and when there is none, the plain line.

With a `cornerRadius` above 0 every right-angled corner is rounded the way React Flow's
`smoothstep` rounds it: the leg before the corner stops `r` short of it, a quadratic curve runs
through the corner point, and the next leg starts `r` past it, where `r` is at most half of each of
the two legs. A point where the line turns back on itself stays a sharp corner. The label stays on
the middle of the straight polyline (`points`), not of the rounded path. `EDGE_CORNER_RADIUS` is
React Flow's own default, so an edge without bends looks the same as one with them.

An edge without bends is the path React Flow's `smoothstep` draws. `smoothStepCorners` reads its
corners back from that path (`M x y L x y ...`, plain decimals).

## The plain line (`directRoute`)

Two neighbouring points that share neither x nor y get a right angle between them. Which way it
turns is the rule:

- the first stretch (handle to first bend) leaves the handle along its side: horizontal from a left
  or right handle, vertical from a top or bottom one;
- the last stretch (last bend to handle) arrives along the side of the target handle: its last leg
  is horizontal into a left or right handle, vertical into a top or bottom one;
- a stretch between two bends turns first: its first leg is perpendicular to the leg before it;
- a stretch whose points already share an axis is a single straight leg.

Points that repeat, and points on a straight run between their neighbours, are dropped. A point
where the line turns back on itself stays, so the line still passes through a bend the user put
there. Without waypoints it is the two-leg or one-leg connection.

## While something moves (`plainPath`)

A line that has to be looked for round the nodes takes up to a few ms, and a drag asks for one at
every move. While a bend of the line or a node at its end is being dragged, the line is drawn plain,
with no search and no check of the rules. It is not always the line `orthogonalPath` gives once they
stop. When the drag ends it is looked for once.

## Routes around blocks (`routed`)

### The grid (`routeGrid`)

The grid has the lines through the handles and the bends, `STANDOFF` outside the nodes and halfway
between them. `STANDOFF` is 2 grid steps: a line the route may turn on, not a leg the route must
make. "Halfway" is the middle of the gap between two boxes on one axis when they do not overlap on
it (it may be the border they share).

With `hasLanes` there are also lines `STANDOFF` beside the handles and the bends and twice
`STANDOFF` outside the nodes, for a stretch that has to come back past the way of another. This grid
is about six times larger, so it is the second try.

With only the bodies in the way (`isBodiesOnly`), the line may also run in the gap of less than a
ring between a handle and the body of the other node, so there is a line halfway across it.

`off` says how far a grid line is from the lines the route takes when nothing but the nodes asks for
another. A turn off them is worse than one on them, so a bend put on a straight run does not move
the corners of the line.

`boxBehind` is the node behind a handle together with the handle: React Flow puts the end of the
line on the outer edge of the handle, so the border of the box passes through the handle. The line
may start on it but never goes inside. The plain line is checked against the bodies only
(`bodiesOf`), without the rings of the handles: it may run along a node.

### The search (`searchWay`, `Frontier`)

A search over (point, heading, bends passed). It goes straight on or turns a right angle, never
back. A turn is made together with the first step after it, so it can never be a U-turn. The target
is entered once, from outside, when every bend has been passed. A bend on a handle or on the bend
before it is no stop of its own.

What a way costs, compared in this order:

1. `ahead`: its length plus the least it still has to go (the A* estimate: to the next bend, then
   from bend to bend and on to the target, never more than the way really has to go);
2. corners;
3. `off`: how far the turns are from the lines the route would take on its own (`offX`, `offY`);
4. `late`: smaller the farther along its heading each turn is made, so of equal lines the one that
   goes on straight longer wins. Each turn adds a positive amount, so the search stays exact.

The queue is kept in typed arrays: the search pushes thousands of entries.

The search does not remember its own way, so a line that runs over a piece of the grid twice is
looked for again with that piece closed to one of the two stretches (`untangled`): the pieces the
first two stretches that share one run over again are closed to one of them, the later first, then
the earlier.

On the grid without the nodes the search ignores them, but a leg that `separated` moves must not be
moved into one: the line would then be thrown away for another, with crossings.

### The limits

- `untangled` takes at most `FIRST_SEARCHES` searches on the small grid, where a way that is not
  found soon is mostly not there, and `MOST_SEARCHES` with the lanes.
- All the searches on one grid may take `MOST_STEPS` states out of the queue together (a few ms).
- The grid with lanes may take `MORE_STEPS`. A line that needs more than `MOST_STEPS` there (about
  1 in 1000 with three bends put anywhere) is found with the steps the grid without the nodes would
  have had. When it is still not found, the way found first is drawn and that grid is not looked at.
  So the steps for one line never come to more than three times `MOST_STEPS`.
- After a search stops at its limit it is not shown that there is no line, and the other grids have
  no more steps to give (`RouteSearchSpent.isExhausted`).

## Hairpins (`separated`, `hairpins`)

A hairpin is a pair of legs that run side by side in opposite directions, closer than a grid step,
with a stretch of the way in common: the line goes out along one and comes back along the other, a
few px away. The search cannot see them: it draws its lines on grid lines that lie 2 px apart where
a bend, the frame of a node and the middle of a gap are close together. Legs on one line (no gap)
are not hairpins: `isRunningOverItself` has them.

`separated` takes the legs of the first hairpin and moves sideways, until it is a grid step from the
other, the one that leaves the fewest hairpins, then the shortest line. It makes at most
`MOST_MOVES` moves for one line; each takes one hairpin away at least. A leg is moved only when the
line then has fewer hairpins and breaks nothing it did not break before: it does not run over
itself, does not go through the boxes, does not touch or cross itself more and passes every bend it
passed. Otherwise the line stays as it was, hairpin and all: the rules of the line are worth more
than the step.

The first and the last leg start and end on a handle, and the legs next to the moved one are
stretched or shortened, so these keep their direction and are not moved.

## Parallel edges (lanes)

Automatic edges between one pair of nodes (the pair is not ordered) get a lane each when there are
two or more of them (`laneAssignments`). An edge with bends keeps its own line; a loop has no other
node to run beside. A single automatic edge has no lane. The lanes follow the ids, so they do not
depend on the order of the list. The answer is kept: the same list, or one with the same ids, ends
and bends, gives the same map without a second look, and a lane that did not change stays the same
object, so an edge outside a changed pair is not drawn again.

An edge that subscribed to the store of the edges itself would be asked at every change of any edge,
and a drag changes them at every move, 700 times over. `laneWatch` keeps one watch of the store per
sheet, asks once, and the readers hear of it only when the lanes are not the ones they had. The
picture of the sheet is drawn beside the sheet being edited, with the same ids, hence one watch and
one set of label heights per sheet.

### The offset

`laneShift` is how far the line is moved off the one it would have alone, to its right hand as it
runs from source to target, in px; 0 for the middle of an odd group. A step between lanes is
`SNAP_STEP`, so a group of an even size is centred with half a step either way: the lines stay a
grid step apart and symmetric about the handle, which does not lie on a grid line itself (a node is
`NODE_HEIGHT` high). The same lines are on the other hand of an edge that runs the other way.

`MOST_SHIFT` keeps the end of the line on the side of its node: nodes are `NODE_HEIGHT` high on
their left and right sides. A group of more than 5 edges does not get farther apart: its outer lines
share a lane.

### The line (`lanePath`)

The line is the one `smoothstep` draws for the edge alone, moved by `laneShift`
(`offsetPolyline`: each leg moved to its right hand, so corners stay corners and the two ends slide
along the sides they are on). A line that cannot be moved stays where it was, and the lane does
without a line of its own: a leg would shrink to nothing or turn inside out, the line turns back on
itself, or the moved line would break a rule of `orthogonalPath` that the line kept alone
(`parallelPath`: leaving, entering, going through a node, running over itself, hairpins).

### The names

The names of the lines of a pair are put apart on the height. The middle of each line by length,
from the top down, is moved down as far as it takes for the two boxes to touch (the centres half of
one height plus half of the other apart, `labelSlot`). The whole row is then moved back so that it
is centred on where the names were. The heights are the measured heights of the names by lane index;
a name not measured takes the place of one line. Every edge of the pair works out the names of all
its lanes the same way, so the names do not depend on which of them is asked.

`LANE_LABEL_PITCH` is the height of a name of one line (12 px of text at 1.4 line height, 4 px of
padding and a 1 px frame on each side, to a multiple of the 4 px step). The names of one pair are at
least this far apart on the height, whatever their width. A name of several lines may still reach
the next. A measured name takes its own height and 1 px of air.

## The layer of edge names

React Flow draws every edge in an SVG of its own, so a name inside the edge is covered by the line
of any edge drawn after it or raised over it. `EdgeLabel` puts the name into the layer of names,
which lies over all the lines. A click on it bubbles through the edge component to the edge (React
events follow the component tree, not the DOM), so it selects the edge as a click on the line does.
Assistive technology reads the name from the `aria-label` of the edge, so the name in the layer is
hidden from it.

The z-index of the layer (`labelLayer`) is above the line React Flow raised highest, so that no line
crosses a name. React Flow raises an edge by `EDGE_RAISE` for being selected and again for each of
its nodes that is selected, so the highest line is the sum over one edge. The library does not
export the number. The names read the z-index from the sheet (`LabelLayerContext`), not from the
edge: it moves with every selection, and an edge that held it would be made anew each time. The
three contexts of the sheet stay three for the same reason.

## What is redrawn (`createFlowEdges`, `createFlowNodes`)

React Flow redraws what it is given a new object for, so the converters remember what they returned.
An edge whose inputs (type, name, ends, positions of the ends, selection) are the same as last time
comes back as the very same object. A node does the same for name, type, position and selection, and
the previous array itself is returned when no node changed. The inputs are compared by value, not by
the reference of the schema object: an undo hands out copies of untouched ones. Only the latest call
is remembered, so removed objects are not kept.

The layer of names is not an input: it is not in the edge. The `waypoints` of the layout are copied,
compared by value and never changed. The same bends keep their array when only the name or the
selection made the edge object anew, because the line is looked for again when the array changes.

`dragged` holds the positions of the nodes being dragged right now; they live only in the canvas
until the drag ends, and the lines follow them. A node whose count in `renewed` went up comes back
as a new object with nothing else changed.

## Sheet bounds (`sheetBounds`)

The canvas fits the view to the nodes only and centres them, so a line outside the nodes stays in
view only if the area grows symmetrically. The box of the nodes is widened evenly around its centre
up to the farthest point of an edge with bends on each axis. The points are the bends and the
corners of the line the sheet draws through them, which goes round a node and may leave the bends
behind. A loop has no bends on the sheet, and a layout entry without an edge is not drawn. A sheet
without nodes is 0 x 0.

## Where a new node goes (`keepClear`, `freeCorner`)

A new node has to be seen. `keepClear` moves the corner of a node centred on a point, by the least,
so that it is neither partly outside the view (the visible part of the sheet), nor partly under what
lies over it, nor beyond the limit of the sheet, and still on the grid. It keeps `SNAP_STEP` from the
edges of the view and from what lies over it. The corner goes into the view first; if that lands it
under what lies over the view, it goes to the nearest side of it that is inside the view. When there
is no room for that, the corner stays where `nodeCornerAt` puts it, which may be beyond the limit.

`freeCorner` then keeps the node off the other nodes. `clear` is what `keepClear` does for a corner
(the corner itself by default). While there is such a place free, the node is in view and not on the
very corner of another node; on that very corner it never is. The places are searched in this order,
in steps of `2 * SNAP_STEP`:

1. down and to the right from the wanted corner, for a place that covers no node;
2. if that way reached the limit, from the first place to the side with more room, likewise;
3. both ways again, for a place where no node stands exactly;
4. the rings around the first place, then the same rings in steps of `SNAP_STEP`;
5. the view is full: the rings without `clear`, so the node goes just past the edge of the view.

## Adding a bend (`insertedWaypoints`, `pinned`)

The bend is put where the clicked point meets the line that is drawn: on the nearest leg, at its own
height or column and snapped to the grid along the leg, so the line keeps its shape. It goes into
the list where the line stays as it is, and when it is on no such place, where it lengthens the line
least. A line with no leg (both ends in one place) takes no bend.

A bend on the line can still make another line the one that is drawn: a shorter one that keeps the
rules through it, or the plain one when it keeps them. Then the bend goes to the corner at an end of
the leg, the one nearer the click first. When that changes the line too, some corners of the line
become bends together with the new one, as few as pin the line where it was (`pinned`): each time
the line drawn through the bends parts from the old one, the corner where it parts becomes a bend.
With every corner a bend, each stretch between two of them is a straight piece of the line, so it is
drawn as it was.

An edge without bends is drawn by React Flow's own route (a Z through the middle, an L), which
`orthogonalPath` does not give for an empty list. There the point alone is added when
`orthogonalPath` through it draws the same corners as the automatic route; otherwise the corners of
the automatic route become bends too, with the new one among them.

Beyond the limit of the sheet the new bends stand at it (`insideLimit`), and the line changes its
shape. The bends the edge had stay where they are.

## Handles and ghosts of bends

The handles (`WaypointHandles`) are drawn in the SVG of the edge, so that Tab reaches them right
after the edge. A drag moves one to the pointer, snapped to the grid, and is one history entry (one
`gesture`). The arrow keys move the focused one a grid step (Shift: `WAYPOINT_LARGE_STEP`; presses
in a row are one history entry, `arrowBend`), snapped on that axis only, so a bend that is off the
grid on the other axis keeps its line. Delete, Backspace or a double click remove it. The line is
made again from the new points, so it stays right-angled. The `nokey` class keeps React Flow from
reading Delete on a handle as "delete the selected edge". After a removal the focus must not fall
back to the page, where the next Delete would remove the edge (`focusAfterRemoval`).

The ghosts (`WaypointGhosts`) are hollow circles on the legs of the selected edge: a click adds a
bend there. They are not reached by Tab and are no handles (their own test id), so the count of
handles stays the count of bends. There is one per leg, in its middle snapped to the grid along the
leg, so a click puts the bend exactly there. When the name lies over the middle, the ghost moves
along the leg to the nearest free place of the grid, to either side of the name. A leg with no such
place (shorter than the name, or too short to hold a ghost) has none. A click waits
`GHOST_CLICK_DELAY` for a second one: a double click is one on the line under the ghost, one bend.

## Dragging a bend (`useBendDrag`, `watchSheet`)

Every move of a drag goes to the store at once and nothing waits for the pointerup, so a drag that
is cut off (the window is closed, the screen is left) has already left its last position in the
document, where the final save finds it.

The drag listens on the handle (the pointer is captured there) and, for what goes past it, on the
sheet. It lasts while the left button is down, whatever the other buttons do. It ends

- at the first pointer event without the left button, or at `pointercancel`;
- when the handle goes away, or when a lost capture cannot be taken again;
- at once and for good when anyone else changes the bends (a key, undo, the inspector);
- at a press of another pointer on a handle;
- at a press on the sheet by a mouse or a pen, for the drag of a mouse or a pen. The drag of a
  finger is not ended by a mouse press on the sheet, which is not listened to for a finger.

`watchSheet` holds what a drag asks of the sheet, from the press on a handle until no button but the
left one is down, or until something is pressed after the drag. The other buttons are not the
sheet's meanwhile: the middle one does not pan it, the secondary one opens no menu, and a press made
during the drag does nothing until it is up, which can be after the drag (Windows opens its menu at
that release).

The pointer events that go past the handle are given to `stray`. Chromium drops the pointer capture
when another button is released, and no `setPointerCapture` takes it again before the next press:
from then on the events go to what is under the pointer.

It listens on the element of the sheet in the capture phase: d3-zoom listens for `mousedown` inside
it, and React, on the root, comes too late.

A press after the drag takes the listeners off before it gets to the sheet, whatever pointer it is
of. So does a press during the drag, which ends it: the first press of this pointer, or of another
mouse or pen (the releases of a pen can all be lost, and its next contact has a new id), but not of
a finger.
