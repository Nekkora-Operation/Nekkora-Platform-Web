import { useState } from 'react';
import { useParams } from 'react-router';
import { Alert, Badge, Button, Card, DescriptionList, Stack, StateView, Text } from 'nekkora-lib';
import { cancelDemand, getDemand, type Demand } from '../../api/catalog';
import { hasReason, isApiError } from '../../api/http';
import { useSession } from '../../area/session';
import { orgPath } from '../../auth/organization';
import { StepUpDialog } from '../../components/StepUpDialog';
import { useResource } from '../../hooks/useResource';
import { accessRefusal } from '../access/shared';
import { DateTimeText, LoadErrorState, NotFoundState, PageHeader, RouteLink, useExpiresOn } from '../product/shared';
import { CATALOG_TEXT, DEMAND_ACT, DEMAND_STATE, isOpenDemand } from './text';
import './catalog.css';

/** CATALOGO-SALDO-001 (E1) — uma demanda: o pedido, a resposta da Nekkora (ao encerrar) e a trilha; cancelar enquanto aberta. */
export function DemandPage() {
  const { org, expired } = useSession();
  const { demandId = '' } = useParams();
  const demand = useResource(() => getDemand(org, demandId), [org, demandId]);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  useExpiresOn(demand.status === 'error' ? demand.error : null);
  const back = { to: orgPath.demands(org), label: 'Voltar às demandas' };

  if (demand.status === 'loading') return <StateView status="loading" title="Carregando a demanda…" />;
  if (demand.status === 'error')
    return isApiError(demand.error, 'not_found') ? (
      <NotFoundState title="Demanda não encontrada nesta organização (ou fora dos seus ambientes de trabalho)." back={back} />
    ) : (
      <LoadErrorState error={demand.error} onRetry={demand.refresh} page />
    );
  const d: Demand = demand.data;
  const st = DEMAND_STATE[d.state];

  return (
    <Stack gap={5}>
      <PageHeader
        title={d.title}
        subtitle={<Badge tone={st.tone}>{st.label}</Badge>}
        back={back}
        onRefresh={demand.refresh}
        refreshing={demand.refreshing}
        actions={
          isOpenDemand(d) ? (
            <Button size="sm" variant="secondary" onClick={() => setCancelling(true)}>
              Cancelar solicitação
            </Button>
          ) : undefined
        }
      />
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <Card>
        <Stack gap={4}>
          <DescriptionList
            items={[
              { term: 'Situação', description: st.label },
              {
                term: 'Oferta',
                description: (
                  <>
                    <RouteLink to={orgPath.catalogOffer(org, d.offer.offerId)}>{d.offer.title}</RouteLink> (versão {d.offer.version})
                  </>
                ),
              },
              { term: 'Ambiente de trabalho', description: d.workspaceName },
              { term: 'Solicitada por', description: d.requestedBy.displayName },
              { term: 'Solicitada em', description: <DateTimeText iso={d.createdAt} /> },
              ...(d.cancelledBy ? [{ term: 'Cancelada por', description: d.cancelledBy.displayName }] : []),
              ...(d.closedAt ? [{ term: d.state === 'CANCELLED' ? 'Cancelada em' : 'Encerrada em', description: <DateTimeText iso={d.closedAt} /> }] : []),
            ]}
          />
          <section aria-label="Descrição">
            <Text variant="h4" as="h2">
              Descrição
            </Text>
            <Text className="pw-catalog__description">{d.description}</Text>
          </section>
          {d.closingNote && (
            <section aria-label="Resposta da Nekkora">
              <Text variant="h4" as="h2">
                Resposta da Nekkora
              </Text>
              <Text className="pw-catalog__description">{d.closingNote}</Text>
            </section>
          )}
        </Stack>
      </Card>
      {d.events && d.events.length > 0 && (
        <Card>
          <section aria-label="Histórico da demanda">
            <Text variant="h4" as="h2">
              Histórico
            </Text>
            <ol className="pw-catalog__list">
              {d.events.map((e, i) => (
                <li key={`${e.act}-${e.at}-${i}`}>
                  {DEMAND_ACT[e.act]} — <DateTimeText iso={e.at} /> — {e.actor ? e.actor.displayName : 'Nekkora'}
                </li>
              ))}
            </ol>
          </section>
        </Card>
      )}
      {cancelling && (
        <StepUpDialog<Demand>
          open
          title={`Cancelar a solicitação "${d.title}"?`}
          confirmLabel="Cancelar solicitação"
          tone="danger"
          guard={{ operation: 'demand.cancel', target: d.demandId }}
          action={() => cancelDemand(org, d.demandId)}
          onDone={() => {
            setCancelling(false);
            setNotice({ tone: 'success', text: 'Solicitação cancelada.' });
            demand.refresh();
          }}
          onClose={() => setCancelling(false)}
          onOutcome={(k) => {
            if (k === 'refused') demand.refresh();
          }}
          refusalText={(e) => (hasReason(e, 'conflict', 'demand_closed') ? `${CATALOG_TEXT.DEMAND_CLOSED} Nada foi alterado.` : accessRefusal(e))}
          uncertainText="Não foi possível confirmar o cancelamento. Atualize a página e confira a situação antes de repetir."
          onUnauthenticated={expired}
        >
          <Text>A Nekkora deixa de analisar esta solicitação. O histórico continua disponível.</Text>
        </StepUpDialog>
      )}
    </Stack>
  );
}
