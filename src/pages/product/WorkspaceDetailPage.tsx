import { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useWorkspacePermissions } from '../../area/useWorkspacePermissions';
import { PermissionsUnverified } from '../../area/PermissionsUnverified';
import { RemoteMachines } from '../agents/RemoteMachines';
import { useParams } from 'react-router';
import { Alert, Button, Card, DescriptionList, Dialog, Heading, LoadMore, Stack, StateView, Text } from 'nekkora-lib';
import { useInternalArea } from '../../area/InternalShell';
import { isApiError } from '../../api/http';
import { getWorkspace, listAutomations } from '../../api/product';
import type { Automation } from '../../api/v1';
import { orgPath } from '../../auth/organization';
import { useSession } from '../../area/session';
import { useCursorList } from '../../hooks/useCursorList';
import { useResource } from '../../hooks/useResource';
import { RouteButton, RouteLink, DateTimeText, errorOf, errorText, isMissing, isSubordinateGone, LoadErrorState, NotFoundState, PageHeader, ResourceStatusBadge, useBackState, useBackTarget, useExpiresOn } from './shared';

const PAGE = 25;

export function WorkspaceDetailPage() {
  const { workspaceId = '' } = useParams();
  return <WorkspaceDetail key={workspaceId} workspaceId={workspaceId} />;
}

/** Detalhe do workspace (L02) e suas automações (L03, paginadas por cursor). */
function WorkspaceDetail({ workspaceId }: { workspaceId: string }) {
  const { org } = useSession();
  const navigate = useNavigate();
  const perms = useWorkspacePermissions(workspaceId);
  const canManage = perms.status === 'ready' && perms.has('automation.manage');
  // "Criar primeira automação" na página inicial chega com o pedido de abrir o diálogo (só se a permissão efetiva permitir)
  const openRequested = (useLocation().state as { openCreate?: boolean } | null)?.openCreate === true;
  const [openHandled, setOpenHandled] = useState(false);
  // T04: criar é uma página própria (nome, primeira versão e ZIP, com retomada)
  if (openRequested && !openHandled && perms.status !== 'loading') {
    setOpenHandled(true);
    if (canManage) navigate(orgPath.newAutomation(org, workspaceId), { replace: true });
  }
  // AMBIENTE-UI-001: o atalho para Licenças e automações só aparece para quem pode abrir essa área (org.manage, como no menu)
  const { permissions: orgPermissions } = useInternalArea();
  const canOpenLicenses = orgPermissions.status === 'ready' && orgPermissions.data.organization.permissions.includes('org.manage');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const back = useBackTarget(orgPath.workspaces(org));
  const backState = useBackState();
  const [refresh, setRefresh] = useState(0);
  const workspace = useResource(() => getWorkspace(org, workspaceId), [org, workspaceId]);
  const automations = useCursorList<Automation>(
    (cursor) => listAutomations(org, workspaceId, { limit: PAGE, cursor }),
    (a) => a.automationId,
    [org, workspaceId, refresh],
  );

  useExpiresOn(errorOf(workspace), automations.error);
  const gone = (workspace.status === 'error' && isMissing(workspace.error)) || isSubordinateGone(automations.error);

  const onRefresh = () => {
    workspace.refresh();
    setRefresh((n) => n + 1);
  };
  const backLink = { to: back, label: 'Voltar para ambientes de trabalho' };

  if (gone) return <NotFoundState title="Ambiente de trabalho não encontrado." back={backLink} />;
  if (workspace.status === 'loading') return <StateView status="loading" title="Carregando ambiente de trabalho…" />;
  if (workspace.status === 'error') {
    return <LoadErrorState error={workspace.error} onRetry={onRefresh} page />;
  }

  const w = workspace.data;
  return (
    <Stack gap={6}>
      <PageHeader
        title={w.name}
        subtitle="Ambiente de trabalho"
        back={backLink}
        onRefresh={onRefresh}
        refreshing={workspace.refreshing}
        actions={
          <>
            <Button ref={detailsButton} variant="secondary" size="sm" onClick={() => setDetailsOpen(true)}>
              Detalhes
            </Button>
            {canManage && w.status === 'active' && (
              <Button size="sm" leftIcon="plus" onClick={() => navigate(orgPath.newAutomation(org, workspaceId))}>
                Criar automação
              </Button>
            )}
          </>
        }
      />
      {/* AMBIENTE-UI-001 (ajuste): o aviso de ativação vem depois do cabeçalho e dos botões */}
      <Alert tone="info" title="Ative suas automações para liberar a execução e o monitoramento.">
        Quem administra a organização pode escolher as automações e as máquinas autorizadas em Administração › Licenças e automações.
        {canOpenLicenses && (
          <>
            {' '}
            <RouteLink to={orgPath.licenses(org)}>Abrir Licenças e automações</RouteLink>
          </>
        )}
      </Alert>
      {perms.status === 'unknown' && <PermissionsUnverified actions="Criar automação e as máquinas habilitadas" onRetry={perms.retry} />}

      <section className="pw-prod__section" aria-labelledby="automacoes-titulo">
        <div className="pw-prod__section-head">
          <Heading level={2} id="automacoes-titulo" className="pw-prod__section-title">
            Automações
          </Heading>
          <RouteButton to={`${orgPath.executions(org)}?aba=historico&workspace=${encodeURIComponent(w.workspaceId)}`} variant="secondary" size="sm">
            Ver execuções deste ambiente
          </RouteButton>
        </div>
        {automations.status === 'loading' ? (
          <StateView status="loading" title="Carregando automações…" />
        ) : automations.status === 'error' ? (
          <LoadErrorState error={automations.error} onRetry={automations.reload} />
        ) : automations.items.length === 0 ? (
          <StateView status="neutral" title="Nenhuma automação neste ambiente de trabalho." />
        ) : (
          <>
            <Text variant="body-sm" color="secondary" id="automacoes-ordem">
              Automações em ordem alfabética.
            </Text>
            {/* AMBIENTE-UI-002: grade de cards (duas colunas; uma em tela estreita), na ordem em que a API devolve */}
            <div className="pw-prod__cards-area">
              <ul className="pw-prod__cards" aria-label="Automações do ambiente de trabalho" aria-describedby="automacoes-ordem">
                {automations.items.map((a) => (
                  <li key={a.automationId}>
                    <AutomationCard automation={a} to={orgPath.automation(org, a.automationId)} backState={backState} />
                  </li>
                ))}
              </ul>
            </div>
            <LoadMore
              hasMore={automations.hasMore}
              loading={automations.status === 'loading-more'}
              onLoadMore={automations.loadMore}
              count={automations.items.length}
              itemLabel={automations.items.length === 1 ? 'automação' : 'automações'}
              error={automations.error && !isApiError(automations.error, 'unauthenticated') ? `${errorText(automations.error).title} A lista exibida continua válida.` : undefined}
              stale={automations.cursorRejected ? 'A lista mudou desde a última página (ou a continuação expirou).' : undefined}
              onRestart={automations.reload}
            />
          </>
        )}
      </section>

      {perms.status === 'ready' && perms.has('automation.execute') && <RemoteMachines workspaceId={w.workspaceId} />}

      <Dialog open={detailsOpen} title="Detalhes do ambiente" onClose={() => setDetailsOpen(false)} returnFocus={detailsButton}>
        <DescriptionList
          items={[
            { key: 'estado', term: 'Estado', description: <ResourceStatusBadge status={w.status} /> },
            { key: 'cliente', term: 'Cliente', description: w.client?.name ?? 'Sem cliente' },
            { key: 'descricao', term: 'Descrição', description: w.description, wide: true },
            { key: 'criado', term: 'Criado em', description: <DateTimeText iso={w.createdAt} /> },
            { key: 'atualizado', term: 'Atualizado em', description: <DateTimeText iso={w.updatedAt} /> },
          ]}
        />
      </Dialog>
    </Stack>
  );
}

/**
 * AMBIENTE-UI-002: card de uma automação do ambiente. Só os dados que a lista já traz (nenhuma leitura por card):
 * nome (link para a página da automação), situação do cadastro, última versão publicada e última atualização. A situação
 * é a do cadastro da automação (Ativo, Suspenso, Arquivado), não diz nada de licença nem de prontidão para executar.
 */
function AutomationCard({ automation: a, to, backState }: { automation: Automation; to: string; backState: unknown }) {
  const v = a.latestPublishedVersion;
  return (
    // o card inteiro é clicável: o link do nome cobre o card (um só destino, um só ponto de foco no teclado)
    <Card as="article" variant="surface" padding="md" interactive className="pw-prod__card" aria-labelledby={`automacao-${a.automationId}`}>
      <div className="pw-prod__card-top">
        <Heading level={3} id={`automacao-${a.automationId}`} className="pw-prod__card-title">
          <RouteLink to={to} state={backState}>
            {a.name}
          </RouteLink>
        </Heading>
        <span className="pw-prod__card-status">
          <span className="nk-visually-hidden">Situação da automação: </span>
          <ResourceStatusBadge status={a.status} />
        </span>
      </div>
      {v ? (
        <Text variant="body-sm" className="pw-prod__card-body">
          Versão {v.versionNumber} publicada em <DateTimeText iso={v.publishedAt} />
        </Text>
      ) : (
        <Text variant="body-sm" color="secondary" className="pw-prod__card-body">
          Nenhuma versão publicada
        </Text>
      )}
      <Text variant="body-sm" color="secondary" className="pw-prod__card-foot">
        Atualizada em <DateTimeText iso={a.updatedAt} />
      </Text>
    </Card>
  );
}
