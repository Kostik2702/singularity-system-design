import type { GalleryDefinition } from '../../../common/types/ui/gallery';
import type { RadioCardOption } from '../../../common/types/ui/radio-card';
import { RadioCard } from './radio-card';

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
