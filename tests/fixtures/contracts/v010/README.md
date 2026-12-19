# Фикстуры круга 0.1.0 (SSD-479 CT-T6, критерий 6, S-16.7)

Схема мира «token» (`tests/fixtures/contracts/two-files.ts`, `tokenWorld`): Web App → Auth Service (HTTP, `contractCount: 1`),
Auth Service → Billing (HTTP, без контрактов); `id` схемы — `sch_v010` (в тестах подставляется настоящий id), имя — «Diagram 1», как в project.json проекта теста (приложение пишет в S имя схемы из проекта).

| Файл              | Чем записан                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `token.head.json` | сериализатор HEAD (`src/storage/serialization`, `parseSchemaFile` → `serializeSchema`), схема с индексом   |
| `token.v010.json` | сериализатор 0.1.0 (`git archive 13c748f src`): `parseSchemaFile(token.head.json)` → `serializeSchema`     |
| `plain.v010.json` | сериализатор 0.1.0: та же схема без `contractCount` (S-16.7 «файл схемы без контрактов, записанный 0.1.0») |

Генератор — разовый vitest-файл в частной копии тестера (`$S/t479/v010-gen.test.ts.keep`): импортирует
`src/storage/serialization` копии и `<v010>/src/storage/serialization/index.ts` дерева 13c748f. Файлы не правятся руками;
`compat-roundtrip.spec.ts` проверяет, что приложение HEAD пишет `token.head.json` побайтно (фикстура живая), что
`token.v010.json` побайтно равен `token.head.json` и что после круга контракты на месте.
