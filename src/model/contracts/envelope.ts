import * as z from 'zod/mini';

/**
 * The contracts of one edge as the file layer sees them: any elements. A contract does not stop
 * the file from being read; the full check of a form is lazy, in `readContract`.
 */
export const ContractEnvelopeSchema = z.array(z.unknown());
