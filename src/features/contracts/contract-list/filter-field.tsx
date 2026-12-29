import type { FilterFieldProps } from '../../../common/types/features/contracts/contract-list';
import { Input } from '../../../ui/components/input';

/** The filter of the list; nothing while there is nothing to filter. */
export function FilterField({ edit, t }: FilterFieldProps) {
  if (edit === undefined || edit.filter === null) {
    return null;
  }

  return (
    <Input
      label={t('filter.label')}
      type="search"
      data-focus="filter"
      value={edit.filter}
      onChange={(event) => edit.onFilter(event.target.value)}
    />
  );
}
