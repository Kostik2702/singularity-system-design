import type { ValueOf } from '@/common/types/shared/value-of';
import type { PROPERTY_ORIGIN } from '@/common/constants/features/editor/property-origin';

export interface OtherProperty {
  /** Keeps two entries with the same key distinct. */
  origin: ValueOf<typeof PROPERTY_ORIGIN>;
  key: string;
  /** Strings verbatim, everything else as pretty-printed JSON. */
  text: string;
}
