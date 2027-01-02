import { isWrittenTwice, meaningOf } from './meaning';
import type { WatchedFile } from './meaning';
import type { Met } from './met';

/** What a bar about a copy says. */
export interface ToldCopy {
  content: string;
  hasRepeatedKey: boolean;
  hasDropped: boolean;
}

/** What the window may know and what it was owed, told by the calls of the storage alone. */
export class Journal {
  faults: string[] = [];
  /** What happened, in order: printed when a run fails. */
  story: string[] = [];
  isStartingOver = false;
  /** The last content an entry read; undefined: nothing was read since it was asked. */
  lastRead: string | null | undefined;
  private confirmed: string | null = null;
  private attempted: string | null = null;
  /** Contents of which the requirement does not say whether they are still known. */
  private gray: (string | null)[] = [];
  /** Copies no file written over has answered for. */
  private spare: string[] = [];
  /** The file changed after the last look at it. */
  private isBlind = false;
  /** It changed between a write and the mark after it: that mark is taken for the one of the write. */
  private isMissed = false;
  private isMarkOwed = false;
  /** Contents that came between the mark and the read: a window that owes a copy takes them unparsed. */
  private unasked: string[] = [];

  constructor(
    readonly file: WatchedFile,
    readonly met: Met,
  ) {}

  /** The window has read or written `meaning`; null: it knows nothing. */
  know(meaning: string | null): void {
    this.confirmed = meaning;
    this.attempted = null;
    this.gray = [];
  }
  noteChange(): void {
    this.isBlind = true;
    this.isMissed = false;
  }
  /** A refused mark tells nothing: the change before it is seen by a read, or not at all. */
  noteMark(isRefused: boolean): void {
    if (this.isMarkOwed) {
      this.isMissed = this.isBlind && !isRefused;
    } else if (!isRefused) {
      this.isBlind = false;
    }

    this.isMarkOwed = false;
  }
  /** Read before a write: what is known of it is known from now on, the rest is not. */
  noteRead(content: string): void {
    if (this.isBlind) {
      this.unasked.push(content);
    }

    const meaning = meaningOf(content, this.file);

    if (meaning === this.confirmed || meaning === this.attempted) {
      const before = [this.confirmed, this.attempted];

      this.know(meaning);
      this.gray = before;
    }
  }
  noteCopy(content: string): void {
    this.spare.push(content);
    const meaning = meaningOf(content, this.file);

    if (!this.isStartingOver && [this.confirmed, this.attempted].includes(meaning)) {
      this.faults.push(`its own content was copied: ${meaning}`);
    }
  }
  /** A copy of a call that failed is taken again when it holds these very bytes. */
  noteCopyTaken(content: string): void {
    if (!this.spare.includes(content)) {
      this.spare.push(content);
    }
  }
  noteAttempt(text: string): void {
    this.attempted = meaningOf(text, this.file);
  }
  noteWrite(lay: string | null, text: string): void {
    const meaning = meaningOf(text, this.file);
    const copied = this.spare.map((copy) => meaningOf(copy, this.file));

    // "Start over" pressed again copies whatever lies there, its own empty file too: it did so before
    if (!this.isStartingOver && copied.includes(meaning)) {
      this.faults.push(`what is written was copied: ${meaning}`);
    }

    if (lay !== null) {
      this.judgeLost(lay, meaning);
    }

    this.spare = [];
    this.isBlind = false;
    this.isMissed = false;
  }
  noteConfirmed(text: string): void {
    this.isMarkOwed = true;
    this.know(meaningOf(text, this.file));
  }

  /** The reason is that of the copy the bar names. */
  judgeTold({ content, hasRepeatedKey, hasDropped }: ToldCopy): void {
    const isTwice = isWrittenTwice(content);
    const isTakenUnparsed = hasDropped && this.unasked.includes(content);

    this.met.twiceTold += hasRepeatedKey ? 1 : 0;

    if (isTwice !== hasRepeatedKey && !(isTwice && isTakenUnparsed)) {
      this.faults.push(`the bar says ${hasRepeatedKey ? 'twice' : 'not twice'}: ${content}`);
    }
  }

  private judgeLost(lay: string, written: string): void {
    if (this.spare.includes(lay)) {
      this.met.copiedOver += 1;
      this.met.orphanCopied += lay.includes('"e_lost"') ? 1 : 0;
      this.met.twiceCopied += isWrittenTwice(lay) ? 1 : 0;

      return;
    }

    const known = [this.confirmed, this.attempted, written, ...this.gray];

    if (!this.isStartingOver && known.includes(meaningOf(lay, this.file))) {
      this.met.knownOver += 1;
    } else if (this.isBlind || this.isMissed) {
      this.met.unguarded += 1;
    } else {
      this.faults.push(`written over with no copy: ${lay}`);
    }
  }
}
