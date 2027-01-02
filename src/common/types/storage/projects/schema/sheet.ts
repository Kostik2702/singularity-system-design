import type { SchemaFile } from '@/common/types/model/schema/schema';
import type {
  CreatedSchema,
  FileReadResult,
  Project,
  ProjectResult,
} from '@/common/types/storage/projects/project';

/** A copy of a sheet that was written over; `hasRepeatedKey`: only the last entry of a key was read from it. */
export interface SheetCopy {
  path: string;
  hasRepeatedKey?: true;
}

/** The texts of a sheet file the window knows: one of them lying there is not copied. */
export interface KnownSheet {
  /** The text last read or written; `null`: none, any file is then unknown. */
  confirmed: string | null;
  /** The text of the last write that was refused. */
  attempted: string | null;
  /** A copy made by a save that did not lay the sheet: not named yet. */
  aside?: SheetCopy;
}

/** What one save leaves to the window; `copy`: to be named now, as the sheet has landed. */
export interface SheetOutcome {
  known: KnownSheet;
  copy?: SheetCopy;
}

/** `sheet`: only when `known` was given to the save. */
export interface SheetNote {
  sheet?: SheetOutcome;
}

export type SheetSaveResult = ProjectResult<Project> & SheetNote;

/** `sheet`: what the window knows of the file it has just read or made; on success only. */
export interface KnownSheetNote {
  sheet?: KnownSheet;
}

export type LoadedSheetResult = FileReadResult<SchemaFile> & KnownSheetNote;

export type CreatedSheetResult = ProjectResult<CreatedSchema> & KnownSheetNote;

export interface MadeSheetCopy extends SheetCopy {
  bytes: Uint8Array;
}

/** What one call of `saveSchema` with `known` holds of the sheet, through its repeat. */
export interface SheetWatch {
  readonly known: KnownSheet;
  readonly copies: MadeSheetCopy[];
  /** The text of the last write that was asked of the storage. */
  sent: string | null;
  /** A known text this save found and has not written over: it still lies on disk. */
  seen?: string | undefined;
  /** The last sheet this save set out to lay is on disk. */
  isLaid: boolean;
}

/** Where a sheet goes; `bytes`: what was read there, `null` without a file. */
export interface SheetPlace {
  file: string;
  bytes: Uint8Array | null;
}

/** A sheet found where `text` is about to be written. */
export interface FoundSheet {
  file: string;
  bytes: Uint8Array;
  text: string;
}

/** What was found at a sheet and judged against `familiar`, for the second look after its copy. */
export interface CopiedSheet {
  found: FoundSheet;
  familiar: FamiliarSheets;
}

/** A sheet found unknown: what the chunk of the copy is given. */
export interface UnknownSheet extends CopiedSheet {
  hasRepeatedKey: true | undefined;
}

/** The bytes of a sheet that are to be copied. */
export interface SheetToCopy {
  file: string;
  bytes: Uint8Array;
  hasRepeatedKey?: true;
}

/** The texts that are not unknown, and the name the window writes. */
export interface FamiliarSheets {
  texts: readonly (string | null)[];
  name: string;
}

export interface SheetVerdict {
  /** The text found, when the window knows it. */
  seen?: string;
  hasRepeatedKey?: true;
}
