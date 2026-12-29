import type { DOC_PART } from '../../constants/model/doc-part';

/** The two parts of the saved document: the schema file and the contracts file. */
export type DocPart = typeof DOC_PART.schema | typeof DOC_PART.contracts;
