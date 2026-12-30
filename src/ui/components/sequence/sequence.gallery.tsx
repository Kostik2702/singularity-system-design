import type { GalleryDefinition } from '@/common/types/ui/gallery';
import type { SequenceLane, SequenceStep } from '@/common/types/ui/components/sequence';
import { Tag } from '@/ui/components/tag';
import { TypeTile } from '@/ui/components/type-tile';
import { Sequence } from './sequence';

function head(type: 'client' | 'service' | 'database', name: string, role: string) {
  return (
    <>
      <TypeTile colorToken={`node-${type}`} icon={type} size="sm" />
      <b className="text-body font-semibold">{name}</b>
      <small className="text-caption text-muted">{role}</small>
    </>
  );
}

const lanes: SequenceLane[] = [
  { key: 'a', head: head('client', 'Web client', 'caller') },
  { key: 'b', head: head('service', 'Auth service', 'callee') },
];

const lanes3: SequenceLane[] = [
  ...lanes,
  { key: 'c', head: head('database', 'Users DB', 'storage') },
];

const steps: SequenceStep[] = [
  {
    key: '1',
    from: 0,
    to: 1,
    label: 'POST /login',
    caption: 'username, password',
    screenReaderLabel: 'Web client → Auth service:',
  },
  {
    key: '2',
    from: 1,
    to: 0,
    label: (
      <>
        <Tag tone="success">200</Tag>
        <span className="font-sans text-muted">LoginReply</span>
      </>
    ),
    screenReaderLabel: 'Auth service → Web client:',
  },
  {
    key: '3',
    from: 1,
    to: 0,
    isDashed: true,
    label: (
      <>
        <Tag tone="danger">401</Tag>
        <span className="font-sans text-muted">Wrong password</span>
      </>
    ),
    screenReaderLabel: 'Auth service → Web client:',
  },
];

const steps3: SequenceStep[] = [
  ...steps.slice(0, 1),
  { key: 'q', from: 1, to: 2, label: 'SELECT user', caption: 'by username' },
  ...steps.slice(1),
];

const gallery: GalleryDefinition = {
  title: 'Sequence',
  examples: [
    {
      name: 'full / 2 дорожки',
      render: () => (
        <div className="w-125 max-w-full rounded-md bg-panel p-2">
          <Sequence label="Flow" lanes={lanes} steps={steps} />
        </div>
      ),
    },
    {
      name: 'full / 3 дорожки',
      render: () => (
        <div className="w-160 max-w-full rounded-md bg-panel p-2">
          <Sequence label="Flow" lanes={lanes3} steps={steps3} />
        </div>
      ),
    },
    {
      name: 'compact',
      render: () => (
        <div className="w-80 max-w-full rounded-md bg-panel p-2">
          <Sequence mode="compact" label="Flow" lanes={lanes} steps={steps} />
        </div>
      ),
    },
    {
      name: 'compact / узкая, подпись с многоточием',
      render: () => (
        <div className="w-40 max-w-full rounded-md bg-panel p-2">
          <Sequence
            mode="compact"
            label="Flow"
            lanes={lanes}
            steps={[{ key: 'x', from: 0, to: 1, label: 'POST /a/very/long/path/that/is/cut' }]}
          />
        </div>
      ),
    },
  ],
};

export default gallery;
