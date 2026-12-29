import type { DOC_PART } from '@/common/constants/model/doc-part';

export type DocPart = typeof DOC_PART.schema | typeof DOC_PART.contracts;
