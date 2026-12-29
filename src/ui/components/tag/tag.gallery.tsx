import type { GalleryDefinition } from '../../../common/types/ui/gallery';
import type { TagTone } from '../../../common/types/ui/tag';
import { Tag } from './tag';

const tones: { tone: TagTone; text: string }[] = [
  { tone: 'neutral', text: 'POST' },
  { tone: 'success', text: '200' },
  { tone: 'danger', text: '401' },
  { tone: 'accent', text: 'publishes' },
  { tone: 'warning', text: 'json?' },
];

const gallery: GalleryDefinition = {
  title: 'Tag',
  examples: tones.map(({ tone, text }) => ({
    name: tone,
    // На panel, как в виде контрактов: success и accent на canvas светлой темы ниже 4,5:1.
    render: () => (
      <div className="rounded-md bg-panel p-2">
        <Tag tone={tone}>{text}</Tag>
      </div>
    ),
  })),
};

export default gallery;
