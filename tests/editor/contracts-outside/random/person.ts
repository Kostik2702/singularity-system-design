// What the person does in the window.
import { expect } from 'vitest';
import { createProjectSession } from '@/features/editor/screen/project-session';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { World } from '@tests/storage/stale-project/support';
import { SCHEMA_X } from '@tests/storage/stale-project/support';
import { createCall, waitUntil } from '@tests/editor/stale-project/orphan/room';
import type { OtherProgram } from './changes';
import type { Journal } from './journal';
import { enteredOf, isWrittenTwice } from './meaning';

type Session = ReturnType<typeof createProjectSession>;

interface CopyBar {
  kind: string;
  path: string;
  hasRepeatedKey?: boolean;
  hasDropped?: boolean;
}

export async function openWindow(world: World, storage: StorageAdapter): Promise<Session> {
  const { project } = await world.open();
  const session = createProjectSession({
    storage,
    initial: project,
    isAutosaveOn: () => false,
    onLeave: () => {},
  });

  session.start();
  await waitUntil(() => expect(session.getSnapshot().session?.schemaId).toBe(SCHEMA_X.id));

  return session;
}

export class Person {
  private count = 0;
  private last: unknown = null;
  private bars: CopyBar[] = [];

  constructor(
    private readonly session: Session,
    private readonly other: OtherProgram,
    private readonly journal: Journal,
  ) {
    session.subscribe(() => this.look());
  }

  get phase(): string {
    return this.editor.contracts.kind;
  }
  /** The contracts as the window has them. */
  get document(): string {
    const { contracts } = this.editor;

    return contracts.kind === 'ready' ? JSON.stringify(contracts.doc) : '';
  }
  async enter(): Promise<void> {
    await this.contracts.enter();
    this.learn();
  }
  leave(): void {
    this.contracts.leave();
    this.learn();
  }
  async readForExport(): Promise<void> {
    await this.contracts.readForExport();
    this.journal.lastRead = undefined;
    this.learn();
  }
  edit(): void {
    const { contracts, dispatch } = this.editor;

    if (contracts.kind !== 'ready') {
      return;
    }

    this.count += 1;
    const title = `mine ${this.count}`;
    const list = (contracts.doc.edges.e1 ?? []) as { id?: string }[];
    const command = list.some((contract) => contract.id === 'c1')
      ? { type: 'setContractValue', edgeId: 'e1', contractId: 'c1', path: ['title'], value: title }
      : { type: 'addContract', edgeId: 'e1', contract: createCall('c1', title) };

    expect(dispatch(command as never)).toMatchObject({ ok: true });
  }
  async save(): Promise<void> {
    const { persistence } = this.open;

    await persistence.save();
    await waitUntil(() => expect(persistence.status).not.toBe('saving'));
    const error = persistence.lastError as { projectError?: { code: string } } | null;

    if (/newer_version|schema_mismatch/.test(error?.projectError?.code ?? '')) {
      this.journal.met.refusedByFile += 1;
    }

    const text = await this.other.lies();

    if (persistence.status === 'saved' && text !== null) {
      this.other.earlier.push(text);
    }

    this.learn();
  }
  async editAndSave(): Promise<void> {
    this.edit();
    await this.save();
  }
  async startOver(): Promise<void> {
    if (this.phase !== 'blocked') {
      return;
    }

    this.journal.isStartingOver = true;
    const done = await this.contracts.startOver().catch(() => null);

    this.journal.isStartingOver = false;
    this.journal.met.startedOver += done === null ? 0 : 1;
    this.learn();
  }
  async enterDamaged(): Promise<void> {
    await this.save();
    this.leave();

    if (this.phase === 'ready') {
      return;
    }

    await this.other.change('damaged');
    await this.enter();
    await this.startOver();
  }
  async reverseAndSave(): Promise<void> {
    await this.contracts.withContracts((loaded) => {
      if (loaded.kind === 'ready') {
        this.journal.met.reversed += 1;
        this.editor.dispatch({ type: 'reverseEdge', id: 'e1' });
      }
    });

    this.learn();
    await this.save();
  }

  /** What the bars since the last time say of the copies they name. */
  async judgeBars(): Promise<void> {
    for (const { path, hasRepeatedKey = false, hasDropped = false } of this.bars.splice(0)) {
      const content = await this.other.copyAt(path);

      this.journal.judgeTold({ content, hasRepeatedKey, hasDropped });
    }
  }

  /** "Start over" gives the path of the copy it makes and not why: its bars are not judged. */
  private look(): void {
    const { notice } = this.session.getSnapshot();
    const isNew = notice !== this.last && notice?.kind === 'contractsAside';

    this.last = notice;

    if (isNew && !this.journal.isStartingOver) {
      this.bars.push(notice as CopyBar);
    }
  }
  private get open() {
    const { session } = this.session.getSnapshot();

    if (session === null) {
      return expect.fail('no diagram is open');
    }

    return session;
  }
  private get editor() {
    return this.open.store.getState();
  }
  private get contracts() {
    return this.open.contracts;
  }
  /** What the entry read is what the window knows; a window with no document knows nothing. */
  private learn(): void {
    const { lastRead } = this.journal;

    if (this.phase === 'unloaded') {
      this.journal.know(null);
    } else if (lastRead !== undefined && this.phase === 'ready') {
      this.journal.met.twiceEntered += isWrittenTwice(lastRead ?? '') ? 1 : 0;
      this.journal.know(enteredOf(lastRead, this.journal.file));
    }

    this.journal.lastRead = undefined;
  }
}
