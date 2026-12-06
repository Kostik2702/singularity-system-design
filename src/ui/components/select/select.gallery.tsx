import type { ReactNode } from 'react';
import { Select, type SelectOption } from './select';

const options: SelectOption[] = [
  { value: 'service', label: 'Service' },
  { value: 'database', label: 'Database' },
  { value: 'queue', label: 'Queue' },
  { value: 'cache', label: 'Cache', disabled: true },
];

const gallery: {
  title: string;
  examples: { name: string; render: () => ReactNode }[];
} = {
  title: 'Select',
  examples: [
    {
      name: 'normal',
      render: () => <Select label="Type" options={options} defaultValue="service" />,
    },
    {
      name: 'placeholder',
      render: () => <Select label="Type" options={options} placeholder="Choose a type" />,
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
      name: 'open (list)',
      render: () => <Select label="Type" options={options} defaultValue="service" defaultOpen />,
    },
  ],
};

export default gallery;
