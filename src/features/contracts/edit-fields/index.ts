/**
 * Поля формы - оболочка и вид. Оболочка читает данные правки (они новые на каждое нажатие) и отдаёт виду значения;
 * вид под `memo` перерисовывается, только если изменилось его значение, предупреждение или команды.
 */
export { AreaField } from './area-field';
export { ExampleField } from './example-field';
export { FieldBlock } from '@/features/contracts/field-block';
export { rawOptions } from '@/features/contracts/field-shared';
export { newPartId } from './new-part-id';
export { PartCards } from '@/features/contracts/part-cards';
export { PickField } from './pick-field';
export { SegField } from './seg-field';
export { TextField } from './text-field';
