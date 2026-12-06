// Страница ?gallery показывает Dialog и Tooltip только как «встроенные» превью (inline, всегда открыты):
// живое поведение (Escape, возврат фокуса, показ по фокусу) в галерее недоступно.
// Этот модуль подгружается в страницу через Vite (/@fs/...) и монтирует НАСТОЯЩИЕ компоненты
// в обычном (не inline) режиме. Он только собирает их вместе, логики продукта здесь нет.
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '../../../src/ui/components/button';
import { Dialog, DialogClose } from '../../../src/ui/components/dialog';
import { Tooltip } from '../../../src/ui/components/tooltip';

export function mountLive(container) {
  createRoot(container).render(
    h(
      'main',
      { 'data-testid': 'live', className: 'flex flex-col gap-4 bg-canvas p-6 text-text' },
      h('h1', { className: 'text-title' }, 'Live'),
      h(Dialog, {
        trigger: h(Button, null, 'Open dialog'),
        title: 'Delete sheet',
        description: 'The sheet and all its nodes will be removed.',
        actions: h(
          'div',
          { className: 'flex gap-2' },
          h(DialogClose, { asChild: true }, h(Button, { variant: 'quiet' }, 'Cancel')),
          h(DialogClose, { asChild: true }, h(Button, { variant: 'primary' }, 'Delete')),
        ),
      }),
      h(Tooltip, { content: 'Undo last change', children: h(Button, null, 'Undo') }),
      h(Button, null, 'Other'),
    ),
  );
}
