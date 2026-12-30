import { EDGE_END } from '@/common/constants/model/edge-end';
import { useEditCommands, useEditSelect } from '@/features/contracts/edit/edit-context';
import { AreaField, TextField } from '@/features/contracts/edit/fields';
import { rolesOf } from '@/features/contracts/roles';

export function CommonFields() {
  const nodes = useEditSelect((data) => {
    const [fromRole, toRole] = rolesOf(data.edge);

    return [
      { node: data.edge.from.name, key: EDGE_END.from, role: fromRole },
      { node: data.edge.to.name, key: EDGE_END.to, role: toRole },
    ];
  });
  const { t } = useEditCommands();

  return (
    <>
      <TextField path={['title']} label={t('form.title')} />
      <AreaField path={['description']} label={t('form.behavior')} />
      <section data-section="responsibility" className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-text">{t('section.responsibility')}</h3>
        {nodes.map(({ node, key, role }) => (
          <AreaField
            key={key}
            path={['responsibility', key]}
            label={t('responsibleEdit', { node, role: t(`role.${role}`) })}
          />
        ))}
      </section>
    </>
  );
}
