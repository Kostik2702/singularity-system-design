import type { GalleryDefinition } from '../../../common/types/ui/gallery';
import { CodeBlock } from './code-block';

const short = '{\n  "id": "ord_42",\n  "status": "created"\n}';
const long = JSON.stringify(
  { items: Array.from({ length: 24 }, (_, i) => ({ sku: `SKU-${i}`, qty: i + 1 })) },
  null,
  2,
);

const gallery: GalleryDefinition = {
  title: 'CodeBlock',
  examples: [
    {
      name: 'с меткой и копированием',
      render: () => (
        <div className="w-100 max-w-full">
          <CodeBlock
            caption="Response body"
            label="json"
            copyLabel="Copy"
            copiedLabel="Copied"
            copyFailedLabel="Couldn't copy"
            code={short}
          />
        </div>
      ),
    },
    {
      name: 'без метки и кнопки',
      render: () => (
        <div className="w-100 max-w-full">
          <CodeBlock caption="Example" code="not json at all" />
        </div>
      ),
    },
    {
      name: 'длинный / ограничение высоты',
      render: () => (
        <div className="w-100 max-w-full">
          <CodeBlock
            caption="Response body"
            label="json"
            copyLabel="Copy"
            codeLabel="Response body"
            code={long}
          />
        </div>
      ),
    },
  ],
};

export default gallery;
