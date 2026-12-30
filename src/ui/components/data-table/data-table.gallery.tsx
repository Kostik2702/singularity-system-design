import type { DataTableColumn, DataTableRow } from '@/common/types/ui/components/data-table';
import type { GalleryDefinition } from '@/common/types/ui/gallery';
import { Icon } from '@/ui/components/icon';
import { DataTable } from './data-table';

const columns: DataTableColumn[] = [
  { key: 'name', header: 'Field', isMonospace: true },
  { key: 'type', header: 'Type', isMonospace: true, isMuted: true, width: '120px' },
  { key: 'required', header: 'Req.', width: '64px' },
  { key: 'description', header: 'Description', isMuted: true },
];

const check = (
  <span className="text-accent">
    <Icon name="check" size="xs" />
    <span className="sr-only">required</span>
  </span>
);

const rows: DataTableRow[] = [
  {
    key: 'id',
    cells: { name: 'id', type: 'string', required: check, description: 'Order identifier' },
  },
  {
    key: 'customer',
    cells: { name: 'customer', type: 'object', required: check, description: 'Who ordered' },
  },
  {
    key: 'customer.name',
    depth: 1,
    cells: { name: 'name', type: 'string', required: null, description: 'Display name' },
  },
  {
    key: 'customer.address.city',
    depth: 2,
    cells: { name: 'city', type: 'string', required: null, description: 'City of delivery' },
  },
];

const gallery: GalleryDefinition = {
  title: 'DataTable',
  examples: [
    {
      name: 'вложенность',
      render: () => (
        <div className="w-150 max-w-full">
          <DataTable label="Fields" columns={columns} rows={rows} />
        </div>
      ),
    },
    {
      name: 'узкий контейнер / прокрутка',
      render: () => (
        <div className="w-60 max-w-full">
          <DataTable label="Fields (narrow)" columns={columns} rows={rows} />
        </div>
      ),
    },
  ],
};

export default gallery;
