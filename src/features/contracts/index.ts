/**
 * Точка входа фичи контрактов. Подключается только динамическим `import()` (правило
 * `contracts-feature-lazy`); `import type` рамке редактора разрешён.
 */
export { ContractsScreen } from './contracts-screen';
export type { ContractsFrameParts, ContractsScreenProps, TrailItem } from './types';
export { flushContractDrafts } from './draft-flush';
