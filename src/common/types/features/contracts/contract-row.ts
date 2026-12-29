/** Действия строки списка в режиме правки: видны при наведении и фокусе внутри строки (ux.md §2.1). */
export interface ContractRowActions {
  /** `undefined` - у строки нет id в файле (null, не-объект), команда ничего бы не нашла: кнопок нет (SSD-649). */
  onDuplicate?: () => void;
  onDelete?: () => void;
  /** `undefined` - двигать некуда. */
  onUp?: () => void;
  onDown?: () => void;
}
