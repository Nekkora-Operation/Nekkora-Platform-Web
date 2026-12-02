import { Badge, Card, Grid, Stack, StateView, Text } from 'nekkora-lib';
import { listCatalogOffers } from '../../api/catalog';
import { useSession } from '../../area/session';
import { orgPath } from '../../auth/organization';
import { useResource } from '../../hooks/useResource';
import { LoadErrorState, PageHeader, RouteLink, useExpiresOn } from '../product/shared';
import { CATALOG_TEXT, priceText } from './text';
import './catalog.css';

/**
 * CATALOGO-SALDO-001 (E1) — "Catálogo": as ofertas publicadas da Nekkora. Só leitura. A oferta de contratação (por exemplo o
 * Monitor) aparece com a indicação de que a contratação ainda não está disponível pela Platform — sem botão de contratar; a
 * oferta sob orçamento leva à solicitação gratuita (na página da oferta).
 */
export function CatalogPage() {
  const { org } = useSession();
  const list = useResource(() => listCatalogOffers(org), [org]);
  useExpiresOn(list.status === 'error' ? list.error : null);
  return (
    <Stack gap={5}>
      <PageHeader title="Catálogo" subtitle="Serviços da Nekkora. Consultar o catálogo não gera cobrança nem compromisso." onRefresh={list.refresh} refreshing={list.refreshing} />
      {list.status === 'loading' ? (
        <StateView status="loading" title="Carregando o catálogo…" />
      ) : list.status === 'error' ? (
        <LoadErrorState error={list.error} onRetry={list.refresh} />
      ) : list.data.items.length === 0 ? (
        <StateView status="neutral" title="Nenhuma oferta publicada no momento." />
      ) : (
        <Grid columns={2} minColumnWidth="280px" gap={4}>
          {list.data.items.map((o) => (
            <Card key={o.offerId}>
              <article className="pw-catalog__card" aria-label={o.title}>
                <Stack gap={2}>
                  <Text variant="h4" as="h2">
                    {o.title}
                  </Text>
                  <Text color="secondary">{o.summary}</Text>
                  <Text variant="body-sm" className="pw-catalog__price">
                    {priceText(o.price)}
                  </Text>
                  {o.availability === 'CONTRACTING_NOT_AVAILABLE' ? (
                    <Text variant="body-sm" color="secondary">
                      {CATALOG_TEXT.CONTRACTING_NOT_AVAILABLE}
                    </Text>
                  ) : (
                    <span>
                      <Badge tone="info">Sob orçamento</Badge>
                    </span>
                  )}
                  <RouteLink to={orgPath.catalogOffer(org, o.offerId)} aria-label={`Ver detalhes de ${o.title}`}>
                    Ver detalhes
                  </RouteLink>
                </Stack>
              </article>
            </Card>
          ))}
        </Grid>
      )}
    </Stack>
  );
}
