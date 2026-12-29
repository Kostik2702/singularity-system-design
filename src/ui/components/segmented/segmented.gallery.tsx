import type { GalleryDefinition } from '../../../common/types/ui/gallery';
import type { SegmentedOption } from '../../../common/types/ui/segmented';
import { SegmentedControl } from './segmented';

const options: SegmentedOption[] = [
  { value: 'select', label: 'Select' },
  { value: 'pan', label: 'Pan' },
  { value: 'connect', label: 'Connect' },
];

const gallery: GalleryDefinition = {
  title: 'SegmentedControl',
  examples: [
    {
      name: 'normal',
      render: () => <SegmentedControl aria-label="Tool" options={options} defaultValue="select" />,
    },
    {
      name: 'hover',
      render: () => (
        <SegmentedControl
          aria-label="Tool"
          options={options}
          defaultValue="select"
          data-preview-hover
        />
      ),
    },
    {
      name: 'focus',
      render: () => (
        <SegmentedControl
          aria-label="Tool"
          options={options}
          defaultValue="select"
          data-preview-focus
        />
      ),
    },
    {
      name: 'disabled',
      render: () => (
        <SegmentedControl aria-label="Tool" options={options} defaultValue="select" disabled />
      ),
    },
  ],
};

export default gallery;
