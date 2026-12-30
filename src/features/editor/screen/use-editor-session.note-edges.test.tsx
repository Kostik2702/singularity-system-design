import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { Project } from '@/common/types/storage/projects/project';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { serializeSchema } from '@/storage/serialization';
import { createProject, createSchema, loadSchema, saveSchema } from '@/storage/projects';
import { makeOldDate } from '@/storage/testing/clock';
import { useEditorSession } from './use-editor-session';

afterEach(cleanup);

/** `a`, `b` take edges; `n` is a note. Three edges are at the note (`in`, `out`, `loop`), two are not. */
function withNoteEdges(base: SchemaFile): SchemaFile {
  return {
    ...base,
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
      { id: 'n', type: 'note', name: 'N' },
    ],
    edges: [
      { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } },
      { id: 'in', type: 'http', from: { node: 'a' }, to: { node: 'n' } },
      { id: 'out', type: 'http', from: { node: 'n' }, to: { node: 'b' } },
      { id: 'loop', type: 'http', from: { node: 'n' }, to: { node: 'n' } },
      { id: 'e2', type: 'grpc', from: { node: 'b' }, to: { node: 'a' }, name: 'back' },
    ],
    layout: {
      nodes: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 }, n: { x: 3, y: 3 } },
      edges: {
        e1: { waypoints: [] },
        in: { waypoints: [{ x: 1, y: 2 }] },
        out: { waypoints: [] },
        loop: { waypoints: [] },
        e2: { waypoints: [{ x: 9, y: 9 }] },
      },
    },
  };
}

/** The schema the cleaned one must equal: no edge at the note, the other edges in their order. */
function expectedClean(base: SchemaFile): SchemaFile {
  const source = withNoteEdges(base);

  return {
    ...source,
    edges: source.edges.filter((edge) => edge.id === 'e1' || edge.id === 'e2'),
    layout: {
      nodes: source.layout.nodes,
      edges: { e1: source.layout.edges['e1']!, e2: source.layout.edges['e2']! },
    },
  };
}

async function setup(prepare: (base: SchemaFile) => SchemaFile, autosave = false) {
  const storage = new MemoryStorage();
  const created = await createProject(storage, { root: '/p', name: 'Chat' }, { now: makeOldDate });

  if (!created.ok) {
    throw new Error('setup');
  }

  const made = await createSchema({ adapter: storage, project: created.value }, 'Alpha', {
    now: makeOldDate,
  });

  if (!made.ok) {
    throw new Error('setup');
  }

  const prepared = prepare(made.value.schema);
  const saved = await saveSchema({ adapter: storage, project: made.value.project }, prepared, {
    now: makeOldDate,
  });

  if (!saved.ok) {
    throw new Error('setup');
  }

  const project: Project = saved.value;
  const getAutosave = () => autosave;
  const hook = renderHook(() =>
    useEditorSession({ storage, initial: project, isAutosaveOn: getAutosave, onLeave: vi.fn() }),
  );

  await waitFor(() => expect(hook.result.current.session).not.toBeNull());
  const onDisk = async () => {
    const loaded = await loadSchema(storage, project, prepared.id);

    if (!loaded.ok) {
      throw new Error('reload');
    }

    return loaded.value;
  };

  return { hook, base: made.value.schema, onDisk, schemaId: prepared.id };
}

describe('opening a schema that has edges at a note', () => {
  it('opens it without those edges and their layout entries, and tells the number', async () => {
    const { hook, base } = await setup(withNoteEdges);

    const state = hook.result.current.session!.store.getState();

    expect(state.schema).toEqual(expectedClean(base));
    expect(hook.result.current.session!.opened).toEqual({
      noteEdgesDropped: 3,
      orphanLayout: 0,
    });
  });

  it('the opened state is not an edit: not dirty, nothing to undo or redo, nothing unsaved', async () => {
    const { hook } = await setup(withNoteEdges);

    const { store, persistence } = hook.result.current.session!;
    const state = store.getState();

    expect(state.isDirty).toBe(false);
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
    expect(persistence.hasUnsavedChanges()).toBe(false);
    expect(hook.result.current.unsavedWork.hasUnsavedChanges()).toBe(false);
  });

  it('the bytes of the cleaned schema are those of the same file written without the edges', async () => {
    const { hook, base } = await setup(withNoteEdges);

    const state = hook.result.current.session!.store.getState();

    expect(serializeSchema(state.schema)).toBe(serializeSchema(expectedClean(base)));
  });

  it('leaves the file as it is until the first ordinary save, which then writes it without the edges', async () => {
    const { hook, onDisk } = await setup(withNoteEdges);

    expect((await onDisk()).edges.map((edge) => edge.id)).toEqual([
      'e1',
      'in',
      'out',
      'loop',
      'e2',
    ]);

    const { store, persistence } = hook.result.current.session!;

    act(() => {
      store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 40, y: 50 }] });
    });

    expect(store.getState().isDirty).toBe(true);

    await act(async () => {
      await persistence.save();
    });

    const written = await onDisk();

    expect(written.edges.map((edge) => edge.id)).toEqual(['e1', 'e2']);
    expect(Object.keys(written.layout.edges)).toEqual(['e1', 'e2']);
    expect(written.layout.nodes['a']).toEqual({ x: 40, y: 50 });
  });

  it('undo after the first edit goes back to the cleaned schema, not to the file as it was', async () => {
    const { hook, base } = await setup(withNoteEdges);

    const { store } = hook.result.current.session!;

    act(() => {
      store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 40, y: 50 }] });
    });

    act(() => {
      store.getState().undo();
    });

    expect(store.getState().schema).toEqual(expectedClean(base));
  });
});

describe('opening a schema without edges at a note', () => {
  it('shows no message, and the schema is the loaded one', async () => {
    const { hook } = await setup((backend) => ({
      ...withNoteEdges(backend),
      edges: [
        { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } },
        { id: 'e2', type: 'grpc', from: { node: 'b' }, to: { node: 'a' }, name: 'back' },
      ],
      layout: {
        ...withNoteEdges(backend).layout,
        edges: { e1: { waypoints: [] }, e2: { waypoints: [{ x: 9, y: 9 }] } },
      },
    }));

    expect(hook.result.current.notice).toBeNull();
    expect(hook.result.current.session!.opened!.noteEdgesDropped).toBe(0);
    const state = hook.result.current.session!.store.getState();

    expect(state.schema.edges.map((edge) => edge.id)).toEqual(['e1', 'e2']);
    expect(state.isDirty).toBe(false);
  });

  it('shows no message for a note that has no edges', async () => {
    const { hook } = await setup((backend) => ({
      ...withNoteEdges(backend),
      edges: [],
      layout: { nodes: {}, edges: {} },
    }));

    expect(hook.result.current.notice).toBeNull();
    expect(hook.result.current.session!.opened!.noteEdgesDropped).toBe(0);
    expect(hook.result.current.session!.store.getState().schema.nodes).toHaveLength(3);
  });
});

describe('switching to another schema', () => {
  it('a message is made when the schema with edges at a note is opened by a switch, and goes when the next one opens', async () => {
    const { hook, schemaId } = await setup(withNoteEdges);

    expect(hook.result.current.session!.opened).toEqual({
      noteEdgesDropped: 3,
      orphanLayout: 0,
    });

    await act(async () => {
      hook.result.current.create('Gamma');
    });

    await waitFor(() => expect(hook.result.current.session?.schemaId).not.toBe(schemaId));
    expect(hook.result.current.notice).toBeNull();
    expect(hook.result.current.session!.opened).toBeUndefined();

    await act(async () => {
      hook.result.current.select(schemaId);
    });

    await waitFor(() => expect(hook.result.current.session?.schemaId).toBe(schemaId));
    expect(hook.result.current.session!.opened).toEqual({
      noteEdgesDropped: 3,
      orphanLayout: 0,
    });
  });
});

describe('opening a schema that has layout entries of nothing (SSD-186)', () => {
  const withOrphans = (base: SchemaFile): SchemaFile => ({
    ...withNoteEdges(base),
    layout: {
      nodes: { ...withNoteEdges(base).layout.nodes, gone: { x: 4, y: 4 } },
      edges: { ...withNoteEdges(base).layout.edges, gone: { waypoints: [] } },
    },
  });

  it('counts them apart from the edges at a note, whose entries are not among them', async () => {
    const { hook, base } = await setup(withOrphans);

    const { store, persistence, opened } = hook.result.current.session!;

    expect(opened).toEqual({ noteEdgesDropped: 3, orphanLayout: 2 });
    expect(hook.result.current.notice).toBeNull();
    expect(store.getState().schema).toEqual(expectedClean(base));
    expect(store.getState().isDirty).toBe(false);
    expect(store.getState().canUndo).toBe(false);
    expect(persistence.hasUnsavedChanges()).toBe(false);
  });
});
