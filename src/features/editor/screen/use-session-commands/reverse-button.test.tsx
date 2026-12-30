import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { initI18n } from '@/i18n';
import { serializeContracts } from '@/storage/serialization';
import { AppContextProvider } from '@/features/app-context';
import { fakeAppContext } from '@/features/app-context/test-support';
import { isContractsPath } from '@/storage/testing/paths';
import { EditorScreen } from '@/features/editor/screen/editor-screen';
import { EDGES, createWorld, ends } from './testing/reversal';
import { probe } from './testing/editor-probe';

vi.mock('@/canvas', async (original) =>
  (await import('./testing/picker-canvas')).pickerCanvas(await original()),
);

vi.mock('@/editor', async (original) =>
  (await import('./testing/editor-probe')).probedEditor(await original()),
);

beforeAll(() => initI18n('en'));

beforeEach(() => {
  probe.store = null;
});

afterEach(cleanup);

describe('the screen: the button of the inspector, as the user meets it', () => {
  async function openScreen(options: Parameters<typeof createWorld>[0] = {}) {
    const world = await createWorld(options);

    render(
      <AppContextProvider value={fakeAppContext({ storage: world.storage })}>
        <EditorScreen dir={world.project.dir} onBack={vi.fn()} />
      </AppContextProvider>,
    );
    await screen.findByTestId('title-block');

    return world;
  }

  const pick = (id: string) => fireEvent.click(screen.getByTestId(`pick-${id}`));
  const text = (testId: string) => screen.getByTestId(testId).textContent;
  const button = () => screen.getByTestId('inspector-reverse');
  const buttonState = () => ({
    busy: button().getAttribute('aria-busy'),
    disabled: button().getAttribute('aria-disabled'),
    isNativeDisabled: button().hasAttribute('disabled'),
  });
  const readInspector = () => ({
    from: text('inspector-from'),
    to: text('inspector-to'),
    entry: screen.getByTestId('contracts-entry').getAttribute('aria-label'),
  });
  // The ends are swapped a moment before the screen is free again: till then a click or an undo does nothing.
  const idle = () => waitFor(() => expect(button().getAttribute('aria-busy')).toBeNull());

  it('unloaded, index > 0: busy while the file is read (no text, not clickable twice), then From and To are swapped, the count is the same, the selection stays', async () => {
    const world = await openScreen();
    const held = world.storage.hold('readText', isContractsPath);

    pick('e1');
    const busy = button().getAttribute('aria-busy');

    expect({ ...readInspector(), button: button().textContent, busy }).toEqual({
      from: 'A',
      to: 'B',
      entry: 'Contracts (1)',
      button: '⇄ Reverse',
      busy: null,
    });

    fireEvent.click(button());
    await held.reached;
    await waitFor(() => expect(button().getAttribute('aria-busy')).toBe('true'));
    expect({ ...buttonState(), text: button().textContent }).toEqual({
      busy: 'true',
      disabled: 'true',
      isNativeDisabled: false,
      text: '⇄ Reverse',
    });
    fireEvent.click(button());
    expect(text('inspector-from')).toBe('A');

    held.release();
    await waitFor(() => expect(text('inspector-from')).toBe('B'));
    await idle();
    // One click took one step: the ready document is reversed once
    expect({
      ...readInspector(),
      disabled: button().getAttribute('aria-disabled'),
      selection: probe.store!.getState().selection,
      alert: screen.queryByRole('alert'),
      undoScope: probe.store!.getState().undoScope,
    }).toEqual({
      from: 'B',
      to: 'A',
      entry: 'Contracts (1)',
      disabled: null,
      selection: { nodes: [], edges: ['e1'] },
      alert: null,
      undoScope: { kind: 'reversal', edges: ['e1'] },
    });
  });

  it('ready: the second click reverses back at once, with no waiting', async () => {
    await openScreen();
    pick('e1');
    fireEvent.click(button());
    await waitFor(() => expect(text('inspector-from')).toBe('B'));
    await idle();
    fireEvent.click(button());
    expect(text('inspector-from')).toBe('A');
    expect(probe.store!.getState().selection).toEqual({ nodes: [], edges: ['e1'] });
  });

  it('index 0: the schema alone is turned', async () => {
    await openScreen();
    pick('e2');
    fireEvent.click(button());
    await waitFor(() => expect(text('inspector-from')).toBe('B'));
    expect(text('inspector-to')).toBe('A');
    expect(probe.store!.getState().undoScope).toMatchObject({ kind: 'schema' });
  });

  it('a loop: aria-disabled and not disabled, the hint says why and is tied to the button, Tab reaches it, a click does nothing', async () => {
    await openScreen();
    pick('e3');
    const element = button();

    expect(element.getAttribute('aria-disabled')).toBe('true');
    expect(element.hasAttribute('disabled')).toBe(false);
    expect(element.getAttribute('tabindex')).toBeNull();
    const hint = document.getElementById(element.getAttribute('aria-describedby')!);

    expect(hint?.textContent).toBe('A loop cannot be reversed: both ends are the same node.');
    element.focus();
    expect(document.activeElement).toBe(element);
    fireEvent.click(element);
    expect(probe.store!.getState().canUndo).toBe(false);
    expect(text('inspector-from')).toBe('A');
    expect(text('inspector-to')).toBe('A');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a usual edge has no hint and no aria-describedby', async () => {
    await openScreen();
    pick('e1');
    expect(button().getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByTestId('inspector-reverse-loop')).toBeNull();
  });

  it('blocked: the red bar names the file, the edge is as it was, and the button is available again', async () => {
    const world = await openScreen({ contracts: '{ not json' });

    pick('e1');
    fireEvent.click(button());
    const bar = await screen.findByRole('alert');

    expect(bar.textContent).toContain(
      `The edge was not reversed: the contracts file ${world.contractsPath} could not be read.`,
    );
    expect(text('inspector-from')).toBe('A');
    expect(probe.store!.getState().canUndo).toBe(false);
    await idle();
    expect(button().getAttribute('aria-disabled')).toBeNull();
  });

  it('a file of a newer version: "Update the app"', async () => {
    await openScreen({
      contracts: (id) => JSON.stringify({ formatVersion: 99, schemaId: id, edges: {} }),
    });
    pick('e1');
    fireEvent.click(button());
    const bar = await screen.findByRole('alert');

    expect(bar.textContent).toContain('written by a newer version of the app. Update the app.');
    expect(text('inspector-from')).toBe('A');
  });

  it('a contract of an unknown form: its own bar, the edge as it was', async () => {
    await openScreen({
      contracts: (id) =>
        serializeContracts({
          formatVersion: 1,
          schemaId: id,
          edges: { e1: [{ id: 'z1', form: 'quantum' }] },
        } as unknown as ContractsFile),
    });
    pick('e1');
    fireEvent.click(button());
    const bar = await screen.findByRole('alert');

    expect(bar.textContent).toContain('contracts of an unknown kind');
    expect(text('inspector-from')).toBe('A');
    expect(probe.store!.getState().canUndo).toBe(false);
  });

  it('a twin: the edge is turned and the screen says there are two like it', async () => {
    await openScreen({
      edges: [...EDGES, { id: 'e4', type: 'http', from: { node: 'b' }, to: { node: 'a' } }],
    });
    pick('e1');
    fireEvent.click(button());
    await waitFor(() => expect(text('inspector-from')).toBe('B'));
    const bar = await screen.findByRole('alert');

    expect(bar.textContent).toContain('B');
    expect(bar.textContent).toContain('HTTP');
  });

  describe('a reversal that waits for the contracts', () => {
    const status = () => screen.getByTestId('frame-status').textContent;
    const ctrlZ = () => fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    const metaZ = () => fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    const ctrlShiftZ = () =>
      fireEvent.keyDown(document.body, { key: 'Z', ctrlKey: true, shiftKey: true });
    const metaShiftZ = () =>
      fireEvent.keyDown(document.body, { key: 'z', metaKey: true, shiftKey: true });
    const ctrlY = () => fireEvent.keyDown(document.body, { key: 'y', ctrlKey: true });

    it('the button of another selected edge is busy too and does nothing; free after the read, and reverses', async () => {
      const world = await openScreen();
      const held = world.storage.hold('readText', isContractsPath);

      pick('e1');
      fireEvent.click(button());
      await held.reached;
      pick('e2');
      expect(text('inspector-from')).toBe('A');
      expect(buttonState()).toEqual({ busy: 'true', disabled: 'true', isNativeDisabled: false });
      fireEvent.click(button());
      const { canUndo } = probe.store!.getState();
      const clicked = { from: text('inspector-from'), e2: ends(probe.store!, 'e2'), canUndo };

      expect(clicked).toEqual({ from: 'A', e2: 'a>b', canUndo: false });

      held.release();
      await waitFor(() => expect(ends(probe.store!, 'e1')).toBe('b>a'));
      await idle();
      expect(button().getAttribute('aria-disabled')).toBeNull();
      expect(ends(probe.store!, 'e2')).toBe('a>b');
      fireEvent.click(button());
      await waitFor(() => expect(text('inspector-from')).toBe('B'));
      expect(ends(probe.store!, 'e2')).toBe('b>a');
    });

    it('undo is not done meanwhile (keys and button), nothing is announced; after the read it undoes the reversal', async () => {
      const world = await openScreen();

      pick('e2');
      fireEvent.click(button());
      await waitFor(() => expect(ends(probe.store!, 'e2')).toBe('b>a'));
      await idle();
      await waitFor(() => expect(probe.store!.getState().contracts.kind).toBe('unloaded'));
      const held = world.storage.hold('readText', isContractsPath);

      pick('e1');
      fireEvent.click(button());
      await held.reached;

      ctrlZ();
      metaZ();
      fireEvent.click(screen.getByTestId('btn-undo'));
      expect(ends(probe.store!, 'e2')).toBe('b>a');
      expect(probe.store!.getState().canUndo).toBe(true);
      expect(status()).toBe('');

      held.release();
      await waitFor(() => expect(ends(probe.store!, 'e1')).toBe('b>a'));
      await idle();
      ctrlZ();
      expect(ends(probe.store!, 'e1')).toBe('a>b');
      expect(ends(probe.store!, 'e2')).toBe('b>a');
      expect(status()).toBe('Undone: edge reversal, back to A → B');
    });

    it('redo is not done meanwhile (keys and button), nothing is announced', async () => {
      const world = await openScreen();

      pick('e2');
      fireEvent.click(button());
      await waitFor(() => expect(ends(probe.store!, 'e2')).toBe('b>a'));
      await idle();
      fireEvent.click(screen.getByTestId('btn-undo'));
      expect(ends(probe.store!, 'e2')).toBe('a>b');
      await waitFor(() => expect(probe.store!.getState().contracts.kind).toBe('unloaded'));
      const before = status();
      const held = world.storage.hold('readText', isContractsPath);

      pick('e1');
      fireEvent.click(button());
      await held.reached;

      ctrlShiftZ();
      metaShiftZ();
      ctrlY();
      fireEvent.click(screen.getByTestId('btn-redo'));
      expect(ends(probe.store!, 'e2')).toBe('a>b');
      expect(probe.store!.getState().canRedo).toBe(true);
      expect(status()).toBe(before);
      held.release();
      await waitFor(() => expect(ends(probe.store!, 'e1')).toBe('b>a'));
    });

    it('a file of a newer version already known: refused at once, not read again, the schema and contracts are as they were', async () => {
      const world = await openScreen({
        contracts: (id) => JSON.stringify({ formatVersion: 99, schemaId: id, edges: {} }),
      });

      pick('e1');
      fireEvent.click(button());
      const first = await screen.findByRole('alert');

      expect(first.textContent).toContain('Update the app');
      await waitFor(() => expect(probe.store!.getState().contracts.kind).toBe('blocked'));
      await idle();
      const reads = () =>
        world.storage.log.filter((call) => call.op === 'readText' && isContractsPath(call.path))
          .length;
      const text0 = await world.storage.readText(world.contractsPath);
      const before = reads();

      fireEvent.click(button());
      await screen.findByRole('alert');
      expect(reads()).toBe(before);
      expect(await world.storage.readText(world.contractsPath)).toBe(text0);
      expect(ends(probe.store!, 'e1')).toBe('a>b');
      expect(button().getAttribute('aria-busy')).toBeNull();
    });
  });
});
