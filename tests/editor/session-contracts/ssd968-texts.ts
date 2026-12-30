// SSD-968: the texts of the requirement (refine/texts-790.json), typed there; not read from the locales of the product.
export const LANGUAGES = ['ru', 'en', 'uk'] as const;
export type Language = (typeof LANGUAGES)[number];
export const TEXTS = {
  'editor.screen.alerts.contractsAsideOwner': {
    ru: 'В файле контрактов лежали контракты другой схемы, «{{owner}}». Они сохранены рядом как {{path}}; записаны контракты из приложения. Чтобы вернуть их схеме «{{owner}}», дайте копии имя {{file}}, если такого файла ещё нет.',
    en: 'The contracts file held the contracts of another schema, “{{owner}}”. They have been kept next to it as {{path}}; the contracts from the app were saved. To give them back to “{{owner}}”, rename the copy to {{file}}, unless that file already exists.',
    uk: 'У файлі контрактів лежали контракти іншої схеми, «{{owner}}». Їх збережено поруч як {{path}}; записано контракти із застосунку. Щоб повернути їх схемі «{{owner}}», дайте копії ім’я {{file}}, якщо такого файлу ще немає.',
  },
  'editor.screen.alerts.contractsAsideOther': {
    ru: 'На месте файла контрактов лежал другой файл. Он сохранён рядом как {{path}}; записаны контракты из приложения.',
    en: 'Another file was in place of the contracts file. It has been kept next to it as {{path}}; the contracts from the app were saved.',
    uk: 'На місці файлу контрактів лежав інший файл. Його збережено поруч як {{path}}; записано контракти із застосунку.',
  },
  'editor.screen.alerts.contractsStartedOverOwner': {
    ru: 'Контракты начаты заново. В прежнем файле были контракты другой схемы, «{{owner}}»; он сохранён рядом как {{path}}. Чтобы вернуть их схеме «{{owner}}», дайте копии имя {{file}}, если такого файла ещё нет.',
    en: 'Contracts started over. The previous file held the contracts of another schema, “{{owner}}”; it has been kept next to it as {{path}}. To give them back to “{{owner}}”, rename the copy to {{file}}, unless that file already exists.',
    uk: 'Контракти почато заново. У попередньому файлі були контракти іншої схеми, «{{owner}}»; його збережено поруч як {{path}}. Щоб повернути їх схемі «{{owner}}», дайте копії ім’я {{file}}, якщо такого файлу ще немає.',
  },
  'contracts:blocked.foreign.text': {
    ru: 'Файл {{path}} записан для схемы «{{owner}}». Похоже, файлы схем переставили вручную. Верните файлы на свои места, например из git, и откройте контракты снова.',
    en: '{{path}} was written for the schema “{{owner}}”. The schema files seem to have been swapped by hand. Put the files back in place, for example from git, and open the contracts again.',
    uk: 'Файл {{path}} записано для схеми «{{owner}}». Схоже, файли схем переставили вручну. Поверніть файли на свої місця, наприклад із git, і відкрийте контракти знову.',
  },
  'contracts:blocked.foreign.textNoOwner': {
    ru: 'Файл {{path}} записан для другой схемы. Похоже, файлы схем переставили вручную. Верните файлы на свои места, например из git, и откройте контракты снова.',
    en: '{{path}} was written for another schema. The schema files seem to have been swapped by hand. Put the files back in place, for example from git, and open the contracts again.',
    uk: 'Файл {{path}} записано для іншої схеми. Схоже, файли схем переставили вручну. Поверніть файли на свої місця, наприклад із git, і відкрийте контракти знову.',
  },
  'errors.contractsPathConflict': {
    ru: 'Путь {{path}} занят файлом схемы «{{owner}}». Переименуйте файл одной из схем вручную — сам файл и его запись в project.json — и откройте проект снова.',
    en: 'The path {{path}} is taken by the file of the schema “{{owner}}”. Rename the file of one of the schemas by hand — the file and its entry in project.json — and open the project again.',
    uk: 'Шлях {{path}} зайнято файлом схеми «{{owner}}». Перейменуйте файл однієї зі схем вручну — сам файл і його запис у project.json — і відкрийте проєкт знову.',
  },
  'errors.contractsPathConflictContracts': {
    ru: 'Путь {{path}} — это файл контрактов схемы «{{owner}}» ({{file}}). Две схемы не могут делить один файл контрактов. Переименуйте файл одной из схем вручную — сам файл и его запись в project.json — и откройте проект снова.',
    en: 'The path {{path}} is the contracts file of the schema “{{owner}}” ({{file}}). Two schemas cannot share one contracts file. Rename the file of one of the schemas by hand — the file and its entry in project.json — and open the project again.',
    uk: 'Шлях {{path}} — це файл контрактів схеми «{{owner}}» ({{file}}). Дві схеми не можуть ділити один файл контрактів. Перейменуйте файл однієї зі схем вручну — сам файл і його запис у project.json — і відкрийте проєкт знову.',
  },
  'errors.contractsPathConflictNoOwner': {
    ru: 'Путь {{path}} занят файлом другой схемы. Переименуйте файл одной из схем вручную — сам файл и его запись в project.json — и откройте проект снова.',
    en: 'The path {{path}} is taken by the file of another schema. Rename the file of one of the schemas by hand — the file and its entry in project.json — and open the project again.',
    uk: 'Шлях {{path}} зайнято файлом іншої схеми. Перейменуйте файл однієї зі схем вручну — сам файл і його запис у project.json — і відкрийте проєкт знову.',
  },
} as const;

export function say(
  key: keyof typeof TEXTS,
  language: Language,
  params: Record<string, string> = {},
) {
  return TEXTS[key][language].replace(/\{\{(\w+)\}\}/g, (_, name: string) => params[name]!);
}
