import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleSchema } from '@/canvas/testing/fixtures';
import { blankSchema } from '@/model/fixtures';
import { contractsFileOf, createProject, createSchema, saveSchema } from '@/storage/projects';
import { serializeContracts } from '@/storage/serialization';
import { DEFAULT_SETTINGS, saveSettings } from '@/storage/settings';
import { unwrap } from '@/storage/testing/results';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { nextTask } from '@/storage/testing/tasks';
import { App } from '@/app/App';
import { loadPlatform } from '@/app/platform';
import {
  type Command,
  random,
  tauri,
  prepareTauri,
  dropTauri,
  resetTauri,
  unmountApp,
  ask,
} from '@/app/testing/tauri-window';
import { sheet } from '@/app/testing/failing-canvas';

// See docs/code/testing.md, "src/app: a window asked to close twice".

vi.mock('@tauri-apps/api/window', async () =>
  (await import('@/app/testing/tauri-window')).windowModule(),
);

vi.mock(
  '@tauri-apps/api/path',
  async () => (await import('@/app/testing/tauri-window')).pathModule,
);
vi.mock('@/storage/adapters/tauri', () => ({ createTauriStorage: () => tauri.storage }));

vi.mock('@/canvas', async (original) =>
  (await import('@/app/testing/failing-canvas')).failingCanvas(await original()),
);

let storage: ScriptedStorage;
let commands: Command[] = [];

beforeAll(prepareTauri);

afterAll(dropTauri);

beforeEach(() => {
  commands = [];
});

beforeEach(() => {
  storage = resetTauri((command) => commands.push(command));
});

afterEach(unmountApp);

describe('the whole app, autosave off', () => {
  interface Point {
    x: number;
    y: number;
  }
  const BENDS: Point[] = [
    { x: 192, y: 72 },
    { x: 216, y: 72 },
  ];
  /** Places on the 12 grid of the sheet: a bend dropped there stays there. */
  const pointA = { x: 132, y: 72 };
  const pointB = { x: 204, y: 36 };
  const pointC = { x: 168, y: 84 };

  async function addProject(root: string, name: string, schemas: string[]) {
    let project = unwrap(await createProject(storage, { root, name }));

    for (const title of schemas) {
      const made = unwrap(await createSchema({ adapter: storage, project }, title));
      const schema = { ...sampleSchema(), id: made.schema.id, name: title };

      schema.layout.edges['e_1'] = { waypoints: BENDS.map((point) => ({ ...point })) };
      project = unwrap(await saveSchema({ adapter: storage, project: made.project }, schema));
    }

    const bends = async (index = 0): Promise<Point[]> => {
      const text = await storage.readText(
        storage.join(project.dir, project.manifest.schemas[index]!.file),
      );

      return JSON.parse(text).layout.edges.e_1.waypoints;
    };

    return { project, bends };
  }

  async function configure() {
    const platform = await loadPlatform();

    await storage.mkdir('/config/app');
    await saveSettings(storage, platform.settingsPath, { ...DEFAULT_SETTINGS, autosave: false });

    return platform.defaultProjectsRoot;
  }

  async function start(isStrict = false) {
    render(isStrict ? <StrictMode children={<App />} /> : <App />);
    await screen.findAllByTestId('project-row');
    await vi.waitFor(() => expect(tauri.listeners.size).toBe(1));
  }

  const openProject = async (name: string) => {
    const rows = await screen.findAllByTestId('project-row');

    await userEvent.click(rows.find((row) => row.textContent?.includes(name))!);
    await screen.findByTestId('canvas-edge');
  };

  const back = () => userEvent.click(screen.getByRole('button', { name: /Back to projects/ }));
  /** The screen is drawn with everything that is ready. */
  const settled = () => act(nextTask);
  const sent = async (count: number) => {
    await vi.waitFor(() => expect(commands).toHaveLength(count));
    await settled();
    expect(commands).toHaveLength(count);
  };

  const question = () => screen.queryByTestId('close-guard-dialog');
  const answer = async (id: 'save' | 'discard' | 'cancel') => {
    await screen.findByTestId('close-guard-dialog');
    await userEvent.click(screen.getByTestId(`close-guard-${id}`));
    await settled();
  };

  const handle = () => screen.getAllByTestId('canvas-waypoint')[0] as unknown as SVGGElement;
  const bend = (): Point => {
    const found = /translate\((-?[\d.]+) (-?[\d.]+)\)/.exec(
      handle().getAttribute('transform') ?? '',
    );

    return { x: Number(found?.[1]), y: Number(found?.[2]) };
  };

  const client = (point: Point) => {
    const [x = 0, y = 0, zoom = 1] = (
      document.querySelector('[data-canvas-viewport]')?.getAttribute('data-canvas-viewport') ?? ''
    )
      .split(',')
      .map(Number);

    return { clientX: point.x * zoom + x, clientY: point.y * zoom + y };
  };

  /** One whole drag of the first bend; says where the bend is after it. */
  const dragBend = async (to: Point) => {
    if (screen.queryAllByTestId('canvas-waypoint').length === 0) {
      fireEvent.click(screen.getByTestId('canvas-edge'));
    }

    const pointer = { pointerId: 1, button: 0 };

    fireEvent.pointerDown(handle(), { ...pointer, buttons: 1, ...client(bend()) });
    fireEvent.pointerMove(handle(), { pointerId: 1, buttons: 1, ...client({ x: 90, y: 110 }) });
    fireEvent.pointerMove(handle(), { pointerId: 1, buttons: 1, ...client(to) });
    fireEvent.pointerUp(handle(), { ...pointer, buttons: 0, ...client(to) });
    await settled();

    return bend();
  };

  it.each(['the list of projects', 'another project, left since'])(
    'command 1 was sent from %s and hangs: the work begun after it is asked about',
    async (from) => {
      const root = await configure();
      const { bends } = await addProject(root, 'Alpha', ['Main']);

      await addProject(root, 'Beta', ['Main']);
      await start();

      if (from !== 'the list of projects') {
        await openProject('Beta');
      }

      ask();
      await sent(1);

      if (from !== 'the list of projects') {
        expect(await dragBend(pointA)).toEqual(BENDS[0]);
        await back();
      }

      await openProject('Alpha');
      expect(await dragBend(pointA)).toEqual(pointA);

      ask();
      await screen.findByTestId('close-guard-dialog');
      expect(commands).toHaveLength(1);
      expect(await bends()).toEqual(BENDS);

      await answer('save');
      await sent(2);
      expect(await bends()).toEqual([pointA, BENDS[1]]);
    },
  );

  it('the same project closed and opened again is new work: it takes edits and is asked about', async () => {
    const { bends } = await addProject(await configure(), 'Alpha', ['Main']);

    await start();
    await openProject('Alpha');
    await dragBend(pointA);
    ask();
    await answer('discard');
    await sent(1);
    expect(await dragBend(pointB)).toEqual(pointA);
    await back();
    await userEvent.click(await screen.findByTestId('leave-discard'));
    await openProject('Alpha');
    expect(await dragBend(pointC)).toEqual(pointC);

    ask();
    await screen.findByTestId('close-guard-dialog');
    expect(commands).toHaveLength(1);

    // The refusal of the first command changes nothing under the open question
    commands[0]!.refuse();
    await settled();
    expect(question()).toBeTruthy();
    await answer('save');
    await sent(2);
    expect(await bends()).toEqual([pointC, BENDS[1]]);
  });

  it('every command refused after the screen was left: nothing of it comes back, the next screen is whole', async () => {
    const root = await configure();
    const alpha = await addProject(root, 'Alpha', ['Main']);
    const beta = await addProject(root, 'Beta', ['Main']);

    await start();
    await openProject('Alpha');
    await dragBend(pointA);
    ask();
    await answer('discard');
    await sent(1);
    ask();
    await sent(2);
    await back();
    await userEvent.click(await screen.findByTestId('leave-discard'));
    await openProject('Beta');
    expect(await dragBend(pointB)).toEqual(pointB);

    for (const command of commands) {
      command.refuse();
    }

    await settled();

    expect(bend()).toEqual(pointB);
    expect(await dragBend(pointC)).toEqual(pointC);
    expect(await alpha.bends()).toEqual(BENDS);
    ask();
    await answer('save');
    await sent(3);
    expect(await alpha.bends()).toEqual(BENDS);
    expect(await beta.bends()).toEqual([pointC, BENDS[1]]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('another schema of the same screen, opened after the decision, takes no edit until the last refusal', async () => {
    const { bends } = await addProject(await configure(), 'Alpha', ['Main', 'Extra']);

    await start();
    await openProject('Alpha');
    ask();
    await sent(1);
    fireEvent.click(screen.getAllByTestId('schema-item')[1]!.querySelector('button')!);
    await vi.waitFor(() =>
      expect(screen.getByTestId('title-block').textContent).toContain('Extra'),
    );
    await settled();
    expect(await dragBend(pointA)).toEqual(BENDS[0]);

    ask();
    await settled();
    expect(question()).toBeNull();
    await sent(2);

    commands[0]!.refuse();
    await settled();
    expect(await dragBend(pointB)).toEqual(BENDS[0]);
    commands[1]!.refuse();
    await settled();
    expect(await dragBend(pointC)).toEqual(pointC);
    ask();
    await answer('save');
    await sent(3);
    expect(await bends(1)).toEqual([pointC, BENDS[1]]);
    expect(await bends(0)).toEqual(BENDS);
  });

  it('the question about leaving is open: a request to close asks its own instead, and only once', async () => {
    const { bends } = await addProject(await configure(), 'Alpha', ['Main']);

    await start();
    await openProject('Alpha');
    await dragBend(pointA);
    await back();
    await screen.findByTestId('leave-dialog-text');

    ask();
    await screen.findByTestId('close-guard-dialog');
    await vi.waitFor(() => expect(screen.queryByTestId('leave-dialog-text')).toBeNull());
    await answer('discard');
    await sent(1);

    // The frozen screen is left through its own question, and that one does not stop the window
    await back();
    await screen.findByTestId('leave-dialog-text');
    ask();
    await settled();
    expect(question()).toBeNull();
    await sent(2);
    expect(await bends()).toEqual(BENDS);
  });

  it('the screen failed after the decision: "Try again" opens new work, and it is asked about', async () => {
    const { bends } = await addProject(await configure(), 'Alpha', ['Main', 'Extra']);

    await start();
    await openProject('Alpha');
    ask();
    await sent(1);
    sheet.crash = true;
    fireEvent.click(screen.getAllByTestId('schema-item')[1]!.querySelector('button')!);
    await screen.findByText('Try again');

    // Nothing is open: no question, one more command
    ask();
    await sent(2);
    expect(question()).toBeNull();

    sheet.crash = false;
    await userEvent.click(screen.getByText('Try again'));
    await screen.findByTestId('canvas-edge');
    expect(await dragBend(pointA)).toEqual(pointA);
    ask();
    await answer('save');
    await sent(3);
    expect(await bends()).toEqual([pointA, BENDS[1]]);
  });

  it('StrictMode: one request, one command; the refusal gives the edits back', async () => {
    await addProject(await configure(), 'Alpha', ['Main']);
    await start(true);
    await openProject('Alpha');
    ask();
    await sent(1);
    ask();
    await sent(2);
    commands[0]!.refuse();
    await settled();
    expect(await dragBend(pointA)).toEqual(BENDS[0]);
    commands[1]!.refuse();
    await settled();
    expect(await dragBend(pointB)).toEqual(pointB);
  });

  async function addTwoProjects(root: string) {
    return {
      Alpha: { ...(await addProject(root, 'Alpha', ['Main'])), saved: BENDS[0]! },
      Beta: { ...(await addProject(root, 'Beta', ['Main'])), saved: BENDS[0]! },
    };
  }

  interface OpenScreen {
    project: 'Alpha' | 'Beta';
    bend: Point;
    isDirty: boolean;
    isFrozen: boolean;
  }

  interface ScreenWalk {
    pick: ReturnType<typeof random>;
    projects: Awaited<ReturnType<typeof addTwoProjects>>;
    model: { isQuestionOpen: boolean; sent: number; alive: Set<number>; waiting: number[] };
    current: OpenScreen | null;
    met: Record<'again' | 'askedWithCommands' | 'refusedEdits' | 'takenAfterRefusal', number>;
    trail: string[];
  }

  function sendFromScreen({ current, model }: ScreenWalk) {
    if (current !== null) {
      current.isFrozen = true;
    }

    model.alive.add(model.sent);
    model.waiting.push(model.sent);
    model.sent += 1;
  }

  async function stepUnderQuestion(walk: ScreenWalk, action: number) {
    if (action < 2) {
      walk.trail.push('request');
      ask();

      return;
    }

    const given = (['save', 'discard', 'cancel'] as const)[walk.pick(3)]!;

    walk.trail.push(given);
    walk.model.isQuestionOpen = false;

    if (given === 'save') {
      walk.projects[walk.current!.project].saved = walk.current!.bend;
      walk.current!.isDirty = false;
    }

    if (given !== 'cancel') {
      sendFromScreen(walk);
    }

    await answer(given);
  }

  function stepRequest(walk: ScreenWalk) {
    const { current, model, met } = walk;

    walk.trail.push('request');

    if (current?.isFrozen) {
      met.again += 1;
    }

    if (current === null || current.isFrozen || !current.isDirty) {
      sendFromScreen(walk);
    } else {
      model.isQuestionOpen = true;

      if (model.alive.size > 0) {
        met.askedWithCommands += 1;
      }
    }

    ask();
  }

  function stepRefuse({ current, model, pick, trail }: ScreenWalk) {
    const [index] = model.waiting.splice(pick(model.waiting.length), 1);

    trail.push(`refuse ${index}`);
    model.alive.delete(index!);

    if (model.alive.size === 0 && current !== null) {
      current.isFrozen = false;
    }

    commands[index!]!.refuse();
  }

  async function stepOpen(walk: ScreenWalk) {
    const project = (['Alpha', 'Beta'] as const)[walk.pick(2)]!;

    walk.trail.push(`open ${project}`);
    await openProject(project);
    walk.current = { project, bend: walk.projects[project].saved, isDirty: false, isFrozen: false };
  }

  async function stepLeave(walk: ScreenWalk, current: OpenScreen) {
    walk.trail.push('leave');
    await back();

    if (current.isDirty) {
      await userEvent.click(await screen.findByTestId('leave-discard'));
    }

    await screen.findAllByTestId('project-row');
    walk.current = null;
  }

  async function stepEdit({ pick, model, met, trail }: ScreenWalk, current: OpenScreen) {
    const to = [pointA, pointB, pointC].filter(({ x }) => x !== current.bend.x)[pick(2)]!;

    trail.push(`edit ${to.x}`);
    await dragBend(to);

    if (current.isFrozen) {
      met.refusedEdits += 1;

      return;
    }

    if (model.sent > 0) {
      met.takenAfterRefusal += 1;
    }

    Object.assign(current, { bend: to, isDirty: true });
  }

  async function takeScreenStep(walk: ScreenWalk) {
    const action = walk.pick(10);

    if (walk.model.isQuestionOpen) {
      await stepUnderQuestion(walk, action);
    } else if (action < 2) {
      stepRequest(walk);
    } else if (action < 3 && walk.model.waiting.length > 0) {
      stepRefuse(walk);
    } else if (walk.current === null) {
      await stepOpen(walk);
    } else if (action < 5) {
      await stepLeave(walk, walk.current);
    } else {
      await stepEdit(walk, walk.current);
    }
  }

  function reselectEdge() {
    if (screen.queryAllByTestId('canvas-waypoint').length === 0) {
      fireEvent.click(screen.getByTestId('canvas-edge'));
    }
  }

  async function expectScreensFollow(
    { model, current, projects, trail }: ScreenWalk,
    step: number,
  ) {
    const at = `step ${step}: ${trail.join(', ')}`;

    expect(question() !== null, at).toBe(model.isQuestionOpen);
    expect(commands.length, at).toBe(model.sent);

    if (current !== null) {
      reselectEdge();
      expect(bend(), at).toEqual(current.bend);
    }

    for (const { bends, saved } of Object.values(projects)) {
      expect((await bends())[0], at).toEqual(saved);
    }
  }

  it('any sequence on the real screens: two projects, one window', async () => {
    const root = await configure();
    const projects = await addTwoProjects(root);

    await start();
    const walk: ScreenWalk = {
      pick: random(330),
      projects,
      model: { isQuestionOpen: false, sent: 0, alive: new Set<number>(), waiting: [] },
      current: null,
      met: { again: 0, askedWithCommands: 0, refusedEdits: 0, takenAfterRefusal: 0 },
      trail: [],
    };

    for (let step = 0; step < 70; step += 1) {
      await takeScreenStep(walk);
      await settled();
      await expectScreensFollow(walk, step);
    }

    for (const [name, times] of Object.entries(walk.met)) {
      expect(times, name).toBeGreaterThan(0);
    }
  }, 30_000);

  async function addProjectWithContract(root: string) {
    let project = unwrap(await createProject(storage, { root, name: 'Alpha' }));
    const added = unwrap(await createSchema({ adapter: storage, project }, 'Main'));
    const schema = blankSchema({
      id: added.schema.id,
      name: 'Main',
      nodes: [
        { id: 'a', type: 'service', name: 'A' },
        { id: 'q', type: 'queue', name: 'Q' },
      ],
      edges: [
        { id: 'e2', type: 'async', from: { node: 'a' }, to: { node: 'q' }, contractCount: 1 },
      ],
      layout: {
        nodes: { a: { x: 0, y: 0 }, q: { x: 240, y: 0 } },
        edges: { e2: { waypoints: [] } },
      },
    });

    project = unwrap(await saveSchema({ adapter: storage, project: added.project }, schema));
    const file = storage.join(project.dir, contractsFileOf(project.manifest.schemas[0]!.file));
    const text = serializeContracts({
      formatVersion: 1,
      schemaId: added.schema.id,
      edges: {
        e2: [{ id: 'm1', form: 'async', name: 'Created', channel: 'orders', direction: 'forward' }],
      },
    } as never);

    await storage.writeText(file, text);

    return file;
  }

  async function editContractName() {
    await openProject('Alpha');
    fireEvent.click(screen.getByTestId('canvas-edge'));
    await userEvent.click(await screen.findByTestId('contracts-entry'));
    const row = await screen.findByTestId('contract-row');

    await userEvent.click(row.querySelector<HTMLElement>('[data-row-key]')!);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  }

  const contractName = () => screen.getByLabelText<HTMLInputElement>('Message name');
  const nameOnDisk = async (file: string) =>
    JSON.parse(await storage.readText(file)).edges.e2[0].name;

  // Typed, left and saved: with no freeze all three would put it on the disk, as the last part of the test shows
  const typeAndSave = async (text: string) => {
    await userEvent.clear(contractName());
    await userEvent.type(contractName(), text);
    await userEvent.tab();
    await userEvent.keyboard('{Control>}s{/Control}');
    await settled();
    await settled();
  };

  it('the text of a contract typed on the frozen screen does not reach the document or the disk', async () => {
    const file = await addProjectWithContract(await configure());

    await start();
    await editContractName();

    await userEvent.type(contractName(), 'X');
    ask();
    await answer('save');
    await sent(1);
    expect(await nameOnDisk(file)).toBe('CreatedX');

    await typeAndSave('Late');
    expect(await nameOnDisk(file)).toBe('CreatedX');
    ask();
    await settled();
    expect(question()).toBeNull();
    await sent(2);
    expect(await nameOnDisk(file)).toBe('CreatedX');

    commands[0]!.refuse();
    commands[1]!.refuse();
    await settled();
    await typeAndSave('After');
    expect(await nameOnDisk(file)).toBe('After');
  });
});
