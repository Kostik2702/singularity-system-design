import { useLayoutEffect, useMemo, useState } from 'react';
import type { EditorHostProps } from '@/common/types/features/contracts/contract-editor';
import {
  EditCommandsContext,
  EditDataContext,
  createEditDataSource,
} from '@/features/contracts/edit-context';
import { ContractEditor } from './contract-editor';

/**
 * Контекст правки контракта: команды и перевод стабильны, пока тот же контракт и язык (NFR-06), данные - новые на
 * каждую правку; форма читает их только в оболочках полей, поэтому сама от нажатия не перерисовывается.
 */
export function EditorHost({ data, commandsFor, t, form, missing }: EditorHostProps) {
  const edgeId = data.edge.id;
  const { contractId } = data;
  const commands = useMemo(
    () => ({ ...commandsFor(edgeId, contractId), t }),
    [commandsFor, edgeId, contractId, t],
  );
  const [source] = useState(() => createEditDataSource(data));

  // новые данные видны читающим уже в этом проходе (поле ввода получает значение вместе с нажатием), подписчикам
  // сообщается после коммита: перерисовываются только те, чей срез изменился
  source.put(data);
  useLayoutEffect(() => {
    source.notify();
  }, [source, data]);

  return (
    <EditCommandsContext.Provider value={commands}>
      <EditDataContext.Provider value={source}>
        <ContractEditor form={form} missing={missing} />
      </EditDataContext.Provider>
    </EditCommandsContext.Provider>
  );
}
