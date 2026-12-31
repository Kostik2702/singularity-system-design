// What another program does to the contracts file.
import type { World } from '@tests/storage/stale-project/support';
import { SCHEMA_Z } from '@tests/storage/stale-project/support';
import { CONTRACTS_PATH_X, createCall, fileOf } from '@tests/editor/stale-project/orphan/room';
import type { Edges } from '@tests/editor/stale-project/orphan/room';
import type { Journal } from './journal';
import type { Dice } from './dice';

type Make = () => Promise<string | null> | string | null;

export type ChangeKind = 'any' | 'of this diagram' | 'damaged';

export class OtherProgram {
  /** Contents the file has had: any of them may come back. */
  readonly earlier: string[] = [];
  private count = 0;

  constructor(
    private readonly world: World,
    private readonly journal: Journal,
    private readonly dice: Dice,
  ) {}

  version(more: Edges = {}): string {
    this.count += 1;

    return fileOf({ e1: [createCall('c1', `theirs ${this.count}`)], ...more });
  }
  async lies(): Promise<string | null> {
    const isThere = await this.world.has(CONTRACTS_PATH_X);

    return isThere ? this.world.get(CONTRACTS_PATH_X) : null;
  }
  async change(kind: ChangeKind = 'any'): Promise<void> {
    const [name, make] = this.dice.pick(this.changesOf(kind));
    const content = await make();
    const title = /(theirs|mine) \d+/.exec(content ?? '');

    this.journal.story.push(`  another program: ${name}, ${title?.[0] ?? 'no title'}`);
    await this.put(content);
  }
  async put(content: string | null): Promise<void> {
    const isThere = await this.world.has(CONTRACTS_PATH_X);

    if (content !== null) {
      await this.world.put(CONTRACTS_PATH_X, content);
    } else if (isThere) {
      await this.world.remove(CONTRACTS_PATH_X);
    }

    this.journal.noteChange();
  }

  private changesOf(kind: ChangeKind): [string, Make][] {
    const own: [string, Make][] = [
      ['another contract', () => this.version()],
      ['an edge that is not there', () => this.version({ e_lost: [createCall('c2')] })],
      ['another edge', () => this.version({ e3: [createCall('c3')] })],
      ['an earlier content', () => this.putBack()],
      ['the same in other words', () => this.respelled()],
    ];
    const damaged: [string, Make][] = [['a damaged file', () => `<<<<<<< ${this.next()}`]];

    if (kind === 'of this diagram') {
      return own;
    }

    if (kind === 'damaged') {
      return damaged;
    }

    return [
      ...own,
      ...damaged,
      ['a newer version', () => `{"formatVersion":2,"schemaId":"n${this.next()}"}`],
      ['another diagram', () => fileOf({ z: [createCall('z', `z ${this.next()}`)] }, SCHEMA_Z.id)],
      ['no file', () => null],
    ];
  }
  private next(): number {
    this.count += 1;

    return this.count;
  }
  private putBack(): string {
    this.journal.met.putBack += 1;

    return this.dice.pick(this.earlier);
  }
  private async respelled(): Promise<string> {
    const text = await this.lies();

    try {
      return JSON.stringify(JSON.parse(text ?? ''), null, this.dice.pick([0, 1, 4]));
    } catch {
      return this.version();
    }
  }
}
