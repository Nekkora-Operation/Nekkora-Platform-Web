import { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useWorkspacePermissions } from '../../area/useWorkspacePermissions';
import { PermissionsUnverified } from '../../area/PermissionsUnverified';
import { RemoteMachines } from '../agents/RemoteMachines';
import { useParams } from 'react-router';
import { Alert, Button, DescriptionList, Dialog, Heading, LoadMore, Stack, StateView, Table, type TableColumn } from 'nekkora-lib';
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
  const columns: TableColumn<Automation>[] = [
    {
      key: 'nome',
      header: 'Automação',
      render: (a) => (
        <RouteLink to={orgPath.automation(org, a.automationId)} state={backState}>
          {a.name}
        </RouteLink>
      ),
    },
    { key: 'estado', header: 'Estado', render: (a) => <ResourceStatusBadge status={a.status} /> },
    {
      key: 'versao',
      header: 'Última versão publicada',
      render: (a) =>
        a.latestPublishedVersion ? (
          <span className="pw-prod__cell">
            <span>versão {a.latestPublishedVersion.versionNumber}</span>
            <span className="pw-prod__muted">
              <DateTimeText iso={a.latestPublishedVersion.publishedAt} />
            </span>
          </span>
        ) : (
          <span className="pw-prod__muted">Nenhuma publicada</span>
        ),
    },
    { key: 'atualizada', header: 'Atualizada em', render: (a) => <DateTimeText iso={a.updatedAt} /> },
  ];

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
            <div className="pw-prod__scroll" role="region" aria-label="Automações do ambiente de trabalho" tabIndex={0}>
              <Table columns={columns} data={automations.items} rowKey="automationId" size="sm" caption="Automações em ordem alfabética." />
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
