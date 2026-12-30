// @vitest-environment node
// What a run remembers: the chance of its seed, the disk, the screen and everything that was started.
import type {
  Session,
  ProjectSession,
} from '@/common/types/features/editor/session/project-session';
import type { Project } from '@/common/types/storage/projects/project';
import { seededRandom } from '@/model/fixtures-random';
import { DIR, TempDisk, folder, putProject } from '@tests/editor/reopen/support';

/** How often the runs met what they are for: a run that never met it would prove nothing. */
export interface Met {
  underWay: number;
  failed: number;
  landed: number;
  inOperation: number;
  twice: number;
  autosaveOff: number;
  left: number;
}

/** A screen that has closed, with its final save. */
export interface Closed {
  current: Session | null;
  closing: Promise<{ ok: boolean }> | null;
  isDone: boolean;
  result: { ok: boolean } | null;
}

export interface Run {
  seed: number;
  met: Met;
  random: () => number;
  trace: string[];
  disk: TempDisk;
  files: ReturnType<typeof folder>;
  /** The disk calls that wait to be let go. */
  parked: (() => void)[];
  isChaotic: boolean;
  /** Everything that was started and must end. */
  pending: Map<string, number>;
  settings: { autosave: boolean };
  live: ProjectSession | null;
  last: Closed | null;
  opened: Project | null;
  count: number;
  problems: Promise<void>[];
}

export async function startRun(seed: number, met: Met): Promise<Run> {
  const random = seededRandom(seed);
  const disk = new TempDisk();

  await putProject(disk.inner, DIR);

  return {
    seed,
    met,
    random,
    trace: [],
    disk,
    files: folder(disk.inner, DIR),
    parked: [],
    isChaotic: true,
    pending: new Map(),
    settings: { autosave: true },
    live: null,
    last: null,
    opened: null,
    count: 0,
    problems: [],
  };
}

export function pick(run: Run, total: number): number {
  return Math.floor(run.random() * total);
}

export function say(run: Run, what: string) {
  return `seed ${run.seed}: ${what}\n${run.trace.join(' | ')}`;
}
