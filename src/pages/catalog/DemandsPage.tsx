import { useSearchParams } from 'react-router';
import { Badge, Card, Select, Stack, StateView, Table, Text, type TableColumn } from 'nekkora-lib';
import { listDemands, type Demand } from '../../api/catalog';
import { useSession } from '../../area/session';
import { orgPath } from '../../auth/organization';
import { useResource } from '../../hooks/useResource';
import { DateTimeText, LoadErrorState, PageHeader, RouteLink, useExpiresOn } from '../product/shared';
import { DEMAND_STATE } from './text';
import './catalog.css';

/**
 * CATALOGO-SALDO-001 (E1) — "Demandas": as solicitações de orçamento dos ambientes de trabalho em que a pessoa pode solicitar
 * (a organização inteira, para quem a administra). Filtro Abertas/Todas na URL.
 */
export function DemandsPage() {
  const { org } = useSession();
  const [params, setParams] = useSearchParams();
  const state = params.get('situacao') === 'todas' ? 'all' : 'open';
  const list = useResource(() => listDemands(org, state), [org, state]);
  useExpiresOn(list.status === 'error' ? list.error : null);

  const columns: TableColumn<Demand>[] = [
    {
      key: 'titulo',
      header: 'Demanda',
      render: (d) => (
        <RouteLink to={orgPath.demand(org, d.demandId)} aria-label={`Abrir a demanda ${d.title}`}>
          {d.title}
        </RouteLink>
      ),
    },
    { key: 'situacao', header: 'Situação', render: (d) => <Badge tone={DEMAND_STATE[d.state].tone}>{DEMAND_STATE[d.state].label}</Badge> },
    { key: 'oferta', header: 'Oferta', render: (d) => `${d.offer.title} (versão ${d.offer.version})` },
    { key: 'ambiente', header: 'Ambiente de trabalho', render: (d) => d.workspaceName },
    { key: 'quem', header: 'Solicitada por', render: (d) => d.requestedBy.displayName },
    { key: 'quando', header: 'Solicitada em', render: (d) => <DateTimeText iso={d.createdAt} /> },
  ];

  return (
    <Stack gap={5}>
      <PageHeader title="Demandas" subtitle="Solicitações de orçamento enviadas à Nekkora. Solicitar não gera cobrança, contrato nem licença." onRefresh={list.refresh} refreshing={list.refreshing} />
      <Card>
        <Select
          label="Situação"
          value={state === 'all' ? 'todas' : 'abertas'}
          onChange={(e) => {
            const next = new URLSearchParams(params);
            if (e.target.value === 'todas') next.set('situacao', 'todas');
            else next.delete('situacao');
            setParams(next, { replace: true });
          }}
          options={[
            { value: 'abertas', label: 'Abertas (recebidas e em análise)' },
            { value: 'todas', label: 'Todas' },
          ]}
        />
      </Card>
      {list.status === 'loading' ? (
        <StateView status="loading" title="Carregando demandas…" />
      ) : list.status === 'error' ? (
        <LoadErrorState error={list.error} onRetry={list.refresh} />
      ) : list.data.items.length === 0 ? (
        <StateView
          status="neutral"
          title={state === 'open' ? 'Nenhuma demanda aberta.' : 'Nenhuma demanda.'}
          description={
            <Text variant="body-sm">
              Para solicitar um orçamento, abra uma oferta sob orçamento no <RouteLink to={orgPath.catalog(org)}>Catálogo</RouteLink>.
            </Text>
          }
        />
      ) : (
        <div className="pw-prod__scroll" role="region" aria-label="Demandas" tabIndex={0}>
          <Table columns={columns} data={list.data.items} rowKey="demandId" size="sm" caption="Demandas, da mais recente para a mais antiga." />
        </div>
      )}
    </Stack>
  );
}
