import type { Language } from '@/common/types/i18n/languages';

// The texts the owner approved, copied by hand and never taken from the locales of the product.
export const APPROVED = {
  schemaFileForeign: {
    ru: 'В файле {{path}} лежит другая схема, «{{owner}}». Похоже, файлы схем переставили или скопировали вне приложения. Не удаляйте этот файл: верните файлы на свои места, например из git, и попробуйте ещё раз.',
    en: 'The file {{path}} holds another diagram, “{{owner}}”. The diagram files seem to have been moved or copied outside the app. Do not delete this file: put the files back in place, for example from git, and try again.',
    uk: 'У файлі {{path}} лежить інша схема, «{{owner}}». Схоже, файли схем переставили або скопіювали поза застосунком. Не видаляйте цей файл: поверніть файли на свої місця, наприклад із git, і спробуйте ще раз.',
  },
  schemaFileOutsider: {
    ru: 'В файле {{path}} лежит другая схема, «{{owner}}», и в этом проекте её нет. Похоже, файл заменили вне приложения. Если схема «{{owner}}» нужна, сохраните копию файла в другой папке. Затем верните прежний файл, например из git, и попробуйте ещё раз.',
    en: 'The file {{path}} holds another diagram, “{{owner}}”, which is not in this project. The file seems to have been replaced outside the app. If you need “{{owner}}”, save a copy of the file in another folder. Then restore the previous file, for example from git, and try again.',
    uk: 'У файлі {{path}} лежить інша схема, «{{owner}}», і в цьому проєкті її немає. Схоже, файл замінили поза застосунком. Якщо схема «{{owner}}» потрібна, збережіть копію файлу в іншій теці. Потім поверніть попередній файл, наприклад із git, і спробуйте ще раз.',
  },
  schemaFileNotThis: {
    ru: 'В файле {{path}} лежит не эта схема. Похоже, файлы проекта переставили вне приложения. Не удаляйте этот файл: верните файлы на свои места, например из git, и попробуйте ещё раз.',
    en: 'The file {{path}} does not hold this diagram. The project files seem to have been moved outside the app. Do not delete this file: put the files back in place, for example from git, and try again.',
    uk: 'У файлі {{path}} лежить не ця схема. Схоже, файли проєкту переставили поза застосунком. Не видаляйте цей файл: поверніть файли на свої місця, наприклад із git, і спробуйте ще раз.',
  },
  deletedFileKept: {
    ru: 'Схема «{{name}}» удалена, а файл {{path}} оставлен: в нём лежит схема «{{owner}}». Если схема «{{owner}}» не открывается, верните этому файлу имя {{file}}.',
    en: 'The diagram “{{name}}” was deleted, but the file {{path}} was kept: it holds the diagram “{{owner}}”. If “{{owner}}” does not open, rename this file back to {{file}}.',
    uk: 'Схему «{{name}}» видалено, а файл {{path}} залишено: у ньому лежить схема «{{owner}}». Якщо схема «{{owner}}» не відкривається, поверніть цьому файлу ім’я {{file}}.',
  },
  deletedFileKeptOutsider: {
    ru: 'Схема «{{name}}» удалена, а файл {{path}} оставлен: в нём лежит другая схема, «{{owner}}», и в этом проекте её нет.',
    en: 'The diagram “{{name}}” was deleted, but the file {{path}} was kept: it holds another diagram, “{{owner}}”, which is not in this project.',
    uk: 'Схему «{{name}}» видалено, а файл {{path}} залишено: у ньому лежить інша схема, «{{owner}}», і в цьому проєкті її немає.',
  },
  deletedFileKeptNameless: {
    ru: 'Схема «{{name}}» удалена, а файл {{path}} оставлен: в нём лежит не эта схема.',
    en: 'The diagram “{{name}}” was deleted, but the file {{path}} was kept: it does not hold this diagram.',
    uk: 'Схему «{{name}}» видалено, а файл {{path}} залишено: у ньому лежить не ця схема.',
  },
} as const;

export const LANGUAGES: readonly Language[] = ['ru', 'en', 'uk'];

export function say(
  key: keyof typeof APPROVED,
  language: Language,
  values: Record<string, string> = {},
): string {
  return APPROVED[key][language].replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name]!);
}
