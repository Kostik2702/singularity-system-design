import type { NodeTypeDef } from '../../../../common/types/model/registry';
import type { SelectOption } from '../../../../common/types/ui/select';

export function typeOptions(
  definitions: readonly Pick<NodeTypeDef, 'key' | 'label'>[],
  current: string,
): SelectOption[] {
  const options = definitions.map((definition) => ({
    value: definition.key,
    label: definition.label,
  }));

  // Незнакомый тип остаётся в списке, чтобы выбор показывал его, а не пустое место.
  if (!definitions.some((definition) => definition.key === current)) {
    options.push({ value: current, label: current });
  }

  return options;
}
