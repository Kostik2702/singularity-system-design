/** Куда положить фокус вида контрактов (FR-119): запрос выполняется один раз, по тому, что есть на экране. */
export type FocusTarget = (
  | { k: 'row'; key: string }
  | { k: 'rowAt'; at: number; key: string }
  | { k: 'first' | 'detail' | 'panel' | 'retry' | 'startOver' | 'back' | 'field' }
) & {
  /** Возврат из детали: список встаёт на прежнее место (FR-24). */
  returns?: boolean;
};

/** Места строк списка перед уходом в деталь: верх строки относительно области прокрутки (FR-24, SSD-873). */
export interface ContractListPlaces {
  /** Строка, с которой ушли. */
  left: string | undefined;
  /** Первой - она, дальше строки, видимые целиком, по порядку; `order` - номер среди строк на экране. */
  rows: readonly (readonly [key: string, top: number, order: number])[];
}
