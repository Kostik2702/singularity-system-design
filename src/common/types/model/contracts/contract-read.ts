import type { Contract } from './contract';

export type ContractRead =
  | { known: true; contract: Contract }
  | { known: false; raw: unknown; reason: 'unknown_form' | 'invalid' | 'duplicate_id' };
