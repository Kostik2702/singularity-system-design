import type { GalleryDefinition } from '@/common/types/ui/gallery';
import type { TagSample } from '@/common/types/ui/components/tag';
import { Tag } from './tag';

const tones: TagSample[] = [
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
    // On `panel`, as in the contracts view: success and accent are below 4.5:1 on a light `canvas`
    render: () => (
      <div className="rounded-md bg-panel p-2">
        <Tag tone={tone}>{text}</Tag>
      </div>
    ),
  })),
};

export default gallery;
