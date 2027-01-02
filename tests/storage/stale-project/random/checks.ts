// What must not happen to the files during an action: they are read past the application.
import type { ContractsBase } from '@/common/types/storage/projects/contracts/contracts';
import { contractsFileOf } from '@/storage/projects';
import type { FileTexts } from '@/storage/testing/file-texts';
import { isContractsPath } from '@/storage/testing/paths';
import { markOf } from '@tests/storage/stale-project/support';
import type { RawEntry, Window } from '@tests/storage/stale-project/support';
import type { Did } from './actions';

export function keysIn(content: string | undefined): {
  id?: string;
  schemaId?: string;
  formatVersion?: number;
} {
  try {
    return JSON.parse(content ?? '') as never;
  } catch {
    return {};
  }
}

export function entriesIn(snap: FileTexts): RawEntry[] {
  return (JSON.parse(snap['project.json']!) as { schemas: RawEntry[] }).schemas;
}

function isSame(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isBackup(name: string): boolean {
  return name.endsWith('.bak.json');
}

interface Change {
  before: FileTexts;
  after: FileTexts;
  did: Did;
}

interface SnapFile {
  name: string;
  content: string;
}

function doubledFile(after: FileTexts): string | null {
  const files = entriesIn(after).map((entry) => entry.file.toLowerCase());

  return new Set(files).size === files.length ? null : `two entries of one file: ${files.join()}`;
}

function foreignFile({ before, after }: Change, one: Window): string | null {
  const was = entriesIn(before);

  for (const entry of entriesIn(after)) {
    const inside = after[entry.file];
    // What another program left so is not the doing of this action
    const isLeft =
      was.find((listedEntry) => listedEntry.id === entry.id)?.file === entry.file &&
      keysIn(before[entry.file]).id === keysIn(inside).id;
    // A lost entry comes back when its file cannot be read or does not say whose it is
    const holder = keysIn(inside).id;
    const isBlind = one.storage.isBroken('readBytes', entry.file) || holder === undefined;

    const isAnother = inside !== undefined && holder !== entry.id;

    if (isAnother && !isLeft && !isBlind) {
      return `${entry.file} is not of ${entry.id}`;
    }
  }

  return null;
}

// A deletion takes only its own files when the entry was gone
function wrongRemoval({ name, content }: SnapFile, was: RawEntry[], target?: string) {
  const { id, schemaId } = keysIn(content);
  const isListed = was.some((entry) => entry.id === target);

  if (!isListed && (isContractsPath(name) ? schemaId : id) !== target) {
    return `the entry of ${target} was gone, but ${name} of ${id ?? schemaId} went`;
  }

  return null;
}

// A schema file that names another schema, or is of a newer format, is not touched by a write
function wrongWrite({ name, content }: SnapFile, { kind, target }: Did) {
  const { id, formatVersion } = keysIn(content);

  if (isContractsPath(name)) {
    return null;
  }

  if (id !== undefined && id !== target) {
    return `${name} of ${id} changed by "${kind}"`;
  }

  return formatVersion === 2 ? `${name} of a newer format changed by "${kind}"` : null;
}

function wrongTouch({ before, after, did }: Change): string | null {
  const was = entriesIn(before);

  for (const [name, content] of Object.entries(before)) {
    if (name === 'project.json' || isBackup(name) || after[name] === content) {
      continue;
    }

    const file = { name, content };
    const wrong =
      did.kind === 'delete' ? wrongRemoval(file, was, did.target) : wrongWrite(file, did);

    if (wrong !== null) {
      return wrong;
    }
  }

  return null;
}

// Also when a file cannot be read and no free name could be looked for
function doubledInList(one: Window): string | null {
  const listed = one.project.manifest.schemas.map((entry) => entry.file.toLowerCase());

  return new Set(listed).size === listed.length
    ? null
    : `one file twice in the list: ${listed.join()}`;
}

function wrongRefusalInTheMiddle({ before, after, did }: Change): string | null {
  const { kind, target } = did;

  if (before['project.json'] !== after['project.json']) {
    return `refused ${kind}, but written`;
  }

  for (const [name, content] of Object.entries(before)) {
    const { id, schemaId } = keysIn(content);

    if ((id ?? schemaId) !== target && after[name] !== content) {
      return `refused ${kind}, but ${name} changed`;
    }
  }

  return null;
}

// The schemas the action does not concern: entry and both files as they were
function changedEntry({ before, after, did }: Change): string | null {
  const now = entriesIn(after);

  for (const entry of entriesIn(before)) {
    if (entry.id === did.target) {
      continue;
    }

    const listedNow = now.find((listedEntry) => listedEntry.id === entry.id);

    if (!isSame(listedNow, entry)) {
      return `the entry of ${entry.id} changed`;
    }
  }

  return null;
}

interface Owners {
  did: Did;
  now: RawEntry[];
  live: Set<string>;
}

/** A deletion takes what is of the deleted schema or of nobody: a file of any other one stays. */
function isRightlyRemoved({ name, content }: SnapFile, target?: string): boolean {
  const { id, schemaId } = keysIn(content);
  const owner = isContractsPath(name) ? (schemaId ?? id) : (id ?? schemaId);

  return owner === undefined || owner === target;
}

function isRightlyChanged(name: string, owner: string | undefined, owners: Owners): boolean {
  const { did, live } = owners;

  if (did.kind === 'delete') {
    return false;
  }

  // The remnant of a deleted schema
  if (owner !== undefined && !live.has(owner) && isContractsPath(name)) {
    return true;
  }

  return isOwnUnsigned(name, owner, owners);
}

// The own file that does not say whose it is is written over
function isOwnUnsigned(name: string, owner: string | undefined, { did, now }: Owners): boolean {
  return (
    owner === undefined &&
    !isContractsPath(name) &&
    now.find((entry) => entry.id === did.target)?.file === name
  );
}

function isCopied({ before, after }: Change, content: string): boolean {
  return Object.entries(after).some(
    ([key, otherContent]) => isBackup(key) && !(key in before) && otherContent === content,
  );
}

/** Whether the action may write over the file, or take it away, without a copy. */
function isRightlyLost({ name, content }: SnapFile, owners: Owners): boolean {
  const { did } = owners;
  const { id, schemaId } = keysIn(content);
  const owner = isContractsPath(name) ? schemaId : id;
  const isOwnRemoval = did.kind === 'delete' && isRightlyRemoved({ name, content }, did.target);

  return owner === did.target || isOwnRemoval || isRightlyChanged(name, owner, owners);
}

function lostFile(change: Change): string | null {
  const { before, after, did } = change;
  const now = entriesIn(after);
  const owners: Owners = { did, now, live: new Set(now.map((entry) => entry.id)) };

  for (const [name, content] of Object.entries(before)) {
    if (name === 'project.json' || after[name] === content) {
      continue;
    }

    if (isBackup(name)) {
      return `a copy changed: ${name}`;
    }

    if (!isRightlyLost({ name, content }, owners) && !isCopied(change, content)) {
      const { id, schemaId } = keysIn(content);
      const owner = (isContractsPath(name) ? schemaId : id) ?? id ?? schemaId;

      return `${name} of ${owner} is lost by "${did.kind}" of ${did.target}`;
    }
  }

  return null;
}

function foreignWrite({ before, after, did }: Change): string | null {
  for (const [name, content] of Object.entries(after)) {
    if (before[name] === content || name === 'project.json' || isBackup(name)) {
      continue;
    }

    const { id, schemaId } = keysIn(content);

    if ((isContractsPath(name) ? schemaId : id) !== did.target) {
      return `${name} written with another owner`;
    }
  }

  return null;
}

function hasContracts(after: FileTexts, file: string, { target, mark }: Did): boolean {
  const doc = after[contractsFileOf(file)] ?? '';

  return keysIn(doc).schemaId === target && doc.includes(mark);
}

function wrongLostContracts({ before, after, did }: Change, file: string): string | null {
  if (before['project.json'] !== after['project.json']) {
    return 'lost, but project.json changed';
  }

  if (after[file] !== undefined) {
    return `lost, but ${file} is there`;
  }

  return hasContracts(after, file, did) ? null : 'lost, and the contracts are not there';
}

function wrongSchema(after: FileTexts, mine: RawEntry, { kind, mark, name }: Did): string | null {
  const schema = after[mine.file];

  if (schema === undefined) {
    return `${kind} accepted, but there is no file`;
  }

  const parsed = JSON.parse(schema) as { name: string; nodes: { id: string; name: string }[] };

  if (kind === 'save' && markOf(parsed) !== mark) {
    return 'the accepted edit is not under the entry';
  }

  if (kind === 'rename' && (mine.name !== name || parsed.name !== name)) {
    return 'two names';
  }

  return null;
}

interface Accepting {
  did: Did;
  bases: Map<string, ContractsBase>;
}

function wrongAcceptedContracts(after: FileTexts, mine: RawEntry, { did, bases }: Accepting) {
  if (!hasContracts(after, mine.file, did)) {
    return 'accepted contracts are not there';
  }

  return bases.has(did.target!) ? null : 'no base';
}

function wrongTarget(
  change: Change,
  one: Window,
  bases: Map<string, ContractsBase>,
): string | null {
  const { after, did } = change;
  const { kind, target } = did;
  const mine = entriesIn(after).find((entry) => entry.id === target);

  if (kind === 'delete') {
    return mine === undefined ? null : 'deleted, but the entry is there';
  }

  if (kind === 'contracts' && did.isLost) {
    return wrongLostContracts(change, mine?.file ?? one.fileOf(target!)!);
  }

  if (mine === undefined) {
    return `${kind} accepted, but there is no entry`;
  }

  if (kind === 'contracts') {
    return wrongAcceptedContracts(after, mine, { did, bases });
  }

  return kind === 'start over' ? null : wrongSchema(after, mine, did);
}

// What no action may leave, whatever it answered
function wrongAnyway(change: Change, one: Window): string | null {
  return (
    doubledFile(change.after) ??
    foreignFile(change, one) ??
    wrongTouch(change) ??
    doubledInList(one)
  );
}

function wrongSuccess(change: Change, one: Window, bases: Map<string, ContractsBase>) {
  return (
    changedEntry(change) ??
    lostFile(change) ??
    foreignWrite(change) ??
    wrongTarget(change, one, bases)
  );
}

/** What is wrong with the project after an action of a window on the schema `target`; null when nothing is. */
export function broken(
  change: Change,
  one: Window,
  bases: Map<string, ContractsBase>,
): string | null {
  const { before, after, did } = change;
  const wrong = wrongAnyway(change, one);

  if (wrong !== null) {
    return wrong;
  }

  if (did.ok) {
    return wrongSuccess(change, one, bases);
  }

  if (did.isMidway) {
    return wrongRefusalInTheMiddle(change);
  }

  return isSame(before, after) ? null : `refused ${did.kind}, but the files changed`;
}

export function filesOf(snap: FileTexts, entry: RawEntry): FileTexts {
  return Object.fromEntries(
    [entry.file, contractsFileOf(entry.file)]
      .filter((name) => name in snap)
      .map((name) => [name, snap[name]!]),
  );
}
