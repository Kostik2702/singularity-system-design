import type { CONTRACTS_FORMAT_VERSION } from '../../../../model/contracts/file';

export interface ContractsFile {
  formatVersion: typeof CONTRACTS_FORMAT_VERSION;
  /** Id схемы-хозяина; сверяется при чтении. */
  schemaId: string;
  /** Ключ — id связи; у связи без контрактов ключа нет. Пишется по id в порядке кодовых единиц. */
  edges: Readonly<Record<string, readonly unknown[]>>;
  /** Незнакомые ключи верхнего уровня сохраняются. */
  [unknown: string]: unknown;
}
