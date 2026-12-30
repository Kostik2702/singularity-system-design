import type { GalleryDefinition } from '@/common/types/ui/gallery';
import type { SelectOption } from '@/common/types/ui/components/select';
import { Select } from './select';

const options: SelectOption[] = [
  { value: 'service', label: 'Service' },
  { value: 'database', label: 'Database' },
  { value: 'queue', label: 'Queue' },
  { value: 'cache', label: 'Cache', disabled: true },
];

const gallery: GalleryDefinition = {
  title: 'Select',
  examples: [
    {
      name: 'normal',
      render: () => <Select label="Type" options={options} defaultValue="service" />,
    },
    {
      name: 'placeholder / подпись слева, ширина 220',
      render: () => (
        <Select
          label="Type"
          options={options}
          placeholder="Choose a type"
          labelPlacement="start"
          triggerWidth="fixed"
        />
      ),
    },
    {
      name: 'hover',
      render: () => (
        <Select label="Type" options={options} defaultValue="service" data-preview-hover />
      ),
    },
    {
      name: 'focus',
      render: () => (
        <Select label="Type" options={options} defaultValue="service" data-preview-focus />
      ),
    },
    {
      name: 'disabled',
      render: () => <Select label="Type" options={options} defaultValue="service" disabled />,
    },
    {
      name: 'hideLabel',
      render: () => (
        <Select label="Field type" options={options} defaultValue="service" isLabelHidden />
      ),
    },
    {
      name: 'open (list)',
      isOverlay: true,
      render: () => <Select label="Type" options={options} defaultValue="service" defaultOpen />,
    },
  ],
};

export default gallery;
