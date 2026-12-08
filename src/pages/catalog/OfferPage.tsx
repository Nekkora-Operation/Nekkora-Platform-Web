import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Alert, Button, Card, DescriptionList, Input, Select, Stack, StateView, Text, Textarea } from 'nekkora-lib';
import { getCatalogOffer, getDemandByKey, listDemandWorkspaces, requestDemand, type CatalogOffer, type Demand, type DemandWorkspace } from '../../api/catalog';
import { hasReason, isApiError } from '../../api/http';
import { useSession } from '../../area/session';
import { orgPath } from '../../auth/organization';
import { StepUpDialog } from '../../components/StepUpDialog';
import { useResource } from '../../hooks/useResource';
import { accessRefusal } from '../access/shared';
import { LoadErrorState, NotFoundState, PageHeader, useExpiresOn } from '../product/shared';
import { CATALOG_TEXT, DESCRIPTION_MAX, DESCRIPTION_MIN, priceText, TITLE_MAX, TITLE_MIN } from './text';
import './catalog.css';

/**
 * CATALOGO-SALDO-001 (E1) — uma oferta (versão vigente). Contratação: só a indicação de que ainda não está disponível pela
 * Platform, NENHUM botão. Sob orçamento: "Solicitar orçamento" só para quem tem ao menos um ambiente de trabalho em que pode
 * solicitar (demand.request).
 */
export function OfferPage() {
  const { org } = useSession();
  const navigate = useNavigate();
  const { offerId = '' } = useParams();
  const offer = useResource(() => getCatalogOffer(org, offerId), [org, offerId]);
  const spaces = useResource(() => listDemandWorkspaces(org), [org]);
  const [requesting, setRequesting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  useExpiresOn(offer.status === 'error' ? offer.error : null);
  const back = { to: orgPath.catalog(org), label: 'Voltar ao catálogo' };

  if (offer.status === 'loading') return <StateView status="loading" title="Carregando a oferta…" />;
  if (offer.status === 'error')
    return isApiError(offer.error, 'not_found') ? (
      <NotFoundState title="Oferta não encontrada ou retirada do catálogo." back={back} />
    ) : (
      <LoadErrorState error={offer.error} onRetry={offer.refresh} page />
    );
  const o = offer.data;
  const workspaces = spaces.status === 'ready' ? spaces.data.items : [];
  const canRequest = o.availability === 'REQUEST_QUOTE' && workspaces.length > 0;

  const created = (d: Demand) => {
    setRequesting(false);
    navigate(orgPath.demand(org, d.demandId));
  };

  return (
    <Stack gap={5}>
      <PageHeader
        title={o.title}
        subtitle={o.summary}
        back={back}
        onRefresh={offer.refresh}
        refreshing={offer.refreshing}
        actions={
          canRequest ? (
            <Button size="sm" onClick={() => setRequesting(true)}>
              Solicitar orçamento
            </Button>
          ) : undefined
        }
      />
      {notice && <Alert tone="warning">{notice}</Alert>}
      {o.availability === 'CONTRACTING_NOT_AVAILABLE' && <Alert tone="info">{CATALOG_TEXT.CONTRACTING_NOT_AVAILABLE}</Alert>}
      {o.availability === 'REQUEST_QUOTE' && spaces.status === 'ready' && workspaces.length === 0 && (
        <Text variant="body-sm" color="secondary">
          A solicitação de orçamento é feita por quem administra a organização ou um ambiente de trabalho.
        </Text>
      )}
      <Card>
        <Stack gap={4}>
          <DescriptionList
            items={[
              { term: 'Preço', description: <span className="pw-catalog__price">{priceText(o.price)}</span> },
              { term: 'Versão da oferta', description: String(o.version) },
            ]}
          />
          <Text className="pw-catalog__description">{o.description}</Text>
          <OfferList title="O que inclui" items={o.includes} />
          <OfferList title="Requisitos" items={o.requirements} />
          <OfferList title="Custos adicionais" items={o.additionalCosts} />
        </Stack>
      </Card>
      {requesting && (
        <DemandDialog
          offer={o}
          workspaces={workspaces}
          onClose={() => setRequesting(false)}
          onCreated={created}
          onOfferChanged={() => {
            setRequesting(false);
            setNotice(CATALOG_TEXT.OFFER_UNAVAILABLE);
            offer.refresh();
          }}
        />
      )}
    </Stack>
  );
}

function OfferList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <Text variant="h4" as="h2">
        {title}
      </Text>
      <ul className="pw-catalog__list">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Solicitação de orçamento: gratuita, sem confirmação de identidade. A `requestKey` nasce ao abrir o diálogo e é a MESMA em
 * toda nova tentativa deste diálogo (a API devolve a mesma demanda). Resultado incerto: o registro da operação bloqueia o
 * reenvio silencioso, e a conferência consulta a demanda pela chave antes de qualquer repetição.
 */
function DemandDialog({
  offer,
  workspaces,
  onClose,
  onCreated,
  onOfferChanged,
}: {
  offer: CatalogOffer;
  workspaces: DemandWorkspace[];
  onClose: () => void;
  onCreated: (d: Demand) => void;
  onOfferChanged: () => void;
}) {
  const { org, expired } = useSession();
  const requestKey = useMemo(() => crypto.randomUUID(), []);
  const found = useRef<Demand | null>(null);
  const changed = useRef(false);
  const [workspaceId, setWorkspaceId] = useState(workspaces.length === 1 ? workspaces[0].workspaceId : '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const t = title.trim();
  const d = description.trim();
  const titleError = t.length > 0 && t.length < TITLE_MIN ? `Use de ${TITLE_MIN} a ${TITLE_MAX} caracteres.` : undefined;
  const descriptionError = d.length > 0 && d.length < DESCRIPTION_MIN ? `Descreva a necessidade com pelo menos ${DESCRIPTION_MIN} caracteres.` : undefined;
  const ready = !!workspaceId && t.length >= TITLE_MIN && t.length <= TITLE_MAX && d.length >= DESCRIPTION_MIN && d.length <= DESCRIPTION_MAX;

  return (
    <StepUpDialog<Demand>
      open
      size="lg"
      title={`Solicitar orçamento: ${offer.title}`}
      confirmLabel="Enviar solicitação"
      ready={ready}
      guard={{ operation: 'demand.request', target: requestKey }}
      action={async () => {
        changed.current = false;
        try {
          return await requestDemand(org, { requestKey, offerId: offer.offerId, offerVersion: offer.version, workspaceId, title: t, description: d });
        } catch (e) {
          // a oferta mudou de versão ou foi retirada: nada foi gravado; a página relê a oferta e avisa
          changed.current = hasReason(e, 'conflict', 'offer_unavailable');
          throw e;
        }
      }}
      onDone={onCreated}
      onClose={onClose}
      onOutcome={(k) => {
        if (k === 'refused' && changed.current) onOfferChanged();
      }}
      refusalText={(e) =>
        hasReason(e, 'conflict', 'offer_unavailable')
          ? `${CATALOG_TEXT.OFFER_UNAVAILABLE} Nada foi enviado.`
          : accessRefusal(e, {
              notFound: 'Você não pode solicitar neste ambiente de trabalho (ou ele não existe mais).',
              conflict: 'Esta solicitação já foi enviada com outro conteúdo. Feche e abra o formulário de novo.',
            })
      }
      uncertainText="Não foi possível confirmar se a solicitação foi registrada. Use “Conferir” antes de repetir: repetir por este formulário não duplica a solicitação."
      verify={async () => {
        try {
          found.current = await getDemandByKey(org, requestKey);
          return true;
        } catch (e) {
          if (isApiError(e, 'not_found')) return false;
          throw e;
        }
      }}
      onVerified={() => found.current && onCreated(found.current)}
      onUnauthenticated={expired}
    >
      <Stack gap={3}>
        <Alert tone="info">{CATALOG_TEXT.FREE_REQUEST}</Alert>
        <Select
          label="Ambiente de trabalho"
          fullWidth
          required
          value={workspaceId}
          placeholder="Escolha o ambiente de trabalho"
          onChange={(e) => setWorkspaceId(e.target.value)}
          options={workspaces.map((w) => ({ value: w.workspaceId, label: w.name }))}
        />
        <Input label="Título" fullWidth required maxLength={TITLE_MAX} value={title} error={titleError} onChange={(e) => setTitle(e.target.value)} />
        <Textarea
          label="Descreva a necessidade"
          fullWidth
          required
          showCount
          maxLength={DESCRIPTION_MAX}
          value={description}
          error={descriptionError}
          hint="O processo, o volume e o resultado esperado ajudam a Nekkora a responder."
          onChange={(e) => setDescription(e.target.value)}
        />
        <Text variant="body-sm" color="secondary">
          Versão da oferta: {offer.version} · {priceText(offer.price)}
        </Text>
      </Stack>
    </StepUpDialog>
  );
}
