import { RadioCard, type RadioCardOption } from './radio-card';
import type { GalleryDefinition } from '../../gallery/types';

const options: RadioCardOption[] = [
  { value: 'png', title: 'PNG image', description: 'Raster picture of the sheet.' },
  { value: 'svg', title: 'SVG image', description: 'Scalable vector picture of the sheet.' },
];

const gallery: GalleryDefinition = {
  title: 'RadioCard',
  examples: [
    {
      name: 'normal',
      render: () => <RadioCard aria-label="Format" options={options} defaultValue="png" />,
    },
    {
      name: 'hover',
      render: () => (
        <RadioCard aria-label="Format" options={options} defaultValue="png" data-preview-hover />
      ),
    },
    {
      name: 'focus',
      render: () => (
        <RadioCard aria-label="Format" options={options} defaultValue="png" data-preview-focus />
      ),
    },
    {
      name: 'disabled',
      render: () => <RadioCard aria-label="Format" options={options} defaultValue="png" disabled />,
    },
  ],
};

export default gallery;
