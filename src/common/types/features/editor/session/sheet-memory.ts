import type { KnownSheet } from '@/common/types/storage/projects/schema/sheet';

/** The texts of the sheet one session knows. It lives in the closure of its session only. */
export interface SheetMemory {
  known: KnownSheet;
}
