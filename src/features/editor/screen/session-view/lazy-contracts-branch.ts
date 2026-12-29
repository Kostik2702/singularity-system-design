import { lazy } from 'react';

// The code of the contracts view (frame, strings, view itself) is loaded at the first entry (FR-125).
export const ContractsBranch = lazy(() =>
  import('../contracts-branch').then((module) => ({ default: module.ContractsBranch })),
);
