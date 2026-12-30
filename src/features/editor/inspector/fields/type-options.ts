import type { NodeTypeDefinition } from '@/common/types/model/registry';
import type { SelectOption } from '@/common/types/ui/components/select';

export function typeOptions(
  definitions: readonly Pick<NodeTypeDefinition, 'key' | 'label'>[],
  current: string,
): SelectOption[] {
  const options = definitions.map((definition) => ({
    value: definition.key,
    label: definition.label,
  }));

  // An unknown type stays in the list, so the select shows it and not an empty place.
  if (!definitions.some((definition) => definition.key === current)) {
    options.push({ value: current, label: current });
  }

  return options;
}
