import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Badge, Card, Grid, Input, Select, Stack, StateView, Table, Text, type TableColumn } from 'nekkora-lib';
import { listScheduleAutomations, type ScheduleAutomationSummary } from '../../api/schedules';
import { useInternalArea } from '../../area/InternalShell';
import { useSession } from '../../area/session';
import { orgPath } from '../../auth/organization';
import { useResource } from '../../hooks/useResource';
import { LoadErrorState, PageHeader, RouteLink, useExpiresOn } from '../product/shared';
import { CANNOT_CREATE, occurrenceText } from './text';

const ALL = '__todos__';

/**
 * AGENDAMENTO-001 (2.1) — "Agendamentos": as automações que a pessoa pode consultar, com os agendamentos ativos e pausados e a
 * próxima ocorrência (no fuso do agendamento). Busca por nome e filtro por ambiente de trabalho (na URL, como em Execuções).
 * Automações sem agendamento também aparecem; o que falta para criar um é dito na linha. Pessoas externas não chegam aqui.
 */
export function SchedulesPage() {
  const { org } = useSession();
  const { workspaces } = useInternalArea();
  const [params, setParams] = useSearchParams();
  const q = params.get('busca') ?? '';
  const workspaceId = params.get('ambiente') ?? ALL;
  const [draft, setDraft] = useState(q);
  const list = useResource(() => listScheduleAutomations(org, { q: q || undefined, workspaceId: workspaceId === ALL ? undefined : workspaceId }), [org, q, workspaceId]);
  useExpiresOn(list.status === 'error' ? list.error : null);

  const setFilter = (p: { busca?: string; ambiente?: string }) => {
    const next = new URLSearchParams(params);
    if (p.busca !== undefined) (p.busca ? next.set('busca', p.busca) : next.delete('busca'));
    if (p.ambiente !== undefined) (p.ambiente && p.ambiente !== ALL ? next.set('ambiente', p.ambiente) : next.delete('ambiente'));
    setParams(next, { replace: true });
  };

  const columns: TableColumn<ScheduleAutomationSummary>[] = [
    { key: 'automacao', header: 'Automação', render: (a) => a.automationName },
    { key: 'ambiente', header: 'Ambiente de trabalho', render: (a) => a.workspaceName },
    {
      key: 'agendamentos',
      header: 'Agendamentos',
      render: (a) =>
        a.active + a.paused === 0 ? (
          <Text variant="body-sm" color="secondary">
            Nenhum
          </Text>
        ) : (
          <span>
            {a.active > 0 && <Badge tone="success">{a.active === 1 ? '1 ativo' : `${a.active} ativos`}</Badge>}{' '}
            {a.paused > 0 && <Badge tone="warning">{a.paused === 1 ? '1 pausado' : `${a.paused} pausados`}</Badge>}
          </span>
        ),
    },
    {
      key: 'proxima',
      header: 'Próxima ocorrência',
      render: (a) =>
        a.nextOccurrence ? (
          occurrenceText(a.nextOccurrence)
        ) : (
          <Text variant="body-sm" color="secondary">
            Nenhuma prevista
          </Text>
        ),
    },
    {
      key: 'acao',
      header: 'Ação',
      render: (a) => (
        <Stack gap={1}>
          <RouteLink to={orgPath.automationSchedules(org, a.automationId)} aria-label={`Abrir os agendamentos de ${a.automationName}`}>
            Abrir agendamentos
          </RouteLink>
          {a.cannotCreate.length > 0 && (
            <Text variant="body-sm" color="secondary">
              {a.cannotCreate.map((c) => CANNOT_CREATE[c]).join(' ')}
            </Text>
          )}
        </Stack>
      ),
    },
  ];

  return (
    <Stack gap={5}>
      <PageHeader title="Agendamentos" subtitle="Execuções remotas que a Platform solicita sozinha, nos dias e horários definidos." onRefresh={list.refresh} refreshing={list.refreshing} />
      <Card>
        <form
          aria-label="Filtros de agendamentos"
          onSubmit={(e) => {
            e.preventDefault();
            setFilter({ busca: draft.trim() });
          }}
        >
          <Grid columns={2} minColumnWidth="220px" gap={4}>
            <Input
              label="Buscar automação"
              type="search"
              fullWidth
              value={draft}
              maxLength={100}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => draft.trim() !== q && setFilter({ busca: draft.trim() })}
              hint="Pelo nome; pressione Enter para buscar."
            />
            <Select
              label="Ambiente de trabalho"
              fullWidth
              value={workspaceId}
              onChange={(e) => setFilter({ ambiente: e.target.value })}
              disabled={workspaces.status === 'loading'}
              options={[
                { value: ALL, label: 'Todos os ambientes de trabalho visíveis' },
                ...workspaces.items.map((w) => ({ value: w.workspaceId, label: w.name })),
                ...(workspaceId !== ALL && !workspaces.items.some((w) => w.workspaceId === workspaceId)
                  ? [{ value: workspaceId, label: `Ambiente de trabalho ${workspaceId.slice(0, 8)}` }]
                  : []),
              ]}
            />
          </Grid>
        </form>
      </Card>
      {list.status === 'loading' ? (
        <StateView status="loading" title="Carregando agendamentos…" />
      ) : list.status === 'error' ? (
        <LoadErrorState error={list.error} onRetry={list.refresh} />
      ) : list.data.items.length === 0 ? (
        <StateView
          status="neutral"
          title={q || workspaceId !== ALL ? 'Nenhuma automação encontrada com esses filtros.' : 'Nenhuma automação para agendar.'}
          description={q || workspaceId !== ALL ? 'Mude a busca ou o ambiente de trabalho.' : 'As automações dos ambientes de trabalho em que você pode consultar agendamentos aparecem aqui.'}
        />
      ) : (
        <div className="pw-prod__scroll" role="region" aria-label="Automações e agendamentos" tabIndex={0}>
          <Table columns={columns} data={list.data.items} rowKey="automationId" size="sm" caption="Automações em ordem alfabética, com os agendamentos e a próxima ocorrência." />
        </div>
      )}
    </Stack>
  );
}
