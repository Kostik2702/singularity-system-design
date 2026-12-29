import type { ValueOf } from '@/common/types/shared/value-of';
import type { PROPERTY_ORIGIN } from '@/common/constants/features/property-origin';

export interface OtherProperty {
  /** Where the entry lives, so two entries with the same key stay distinct. */
  origin: ValueOf<typeof PROPERTY_ORIGIN>;
  key: string;
  /** Strings verbatim, everything else as pretty-printed JSON. */
  text: string;
}
