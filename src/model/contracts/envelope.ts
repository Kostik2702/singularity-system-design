import * as zod from 'zod/mini';

/** Any elements: a contract does not stop the file from being read, `readContract` checks its form later. */
export const ContractEnvelopeSchema = zod.array(zod.unknown());
