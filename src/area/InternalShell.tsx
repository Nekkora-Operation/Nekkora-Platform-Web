import { isLicenseOperator } from '../api/licenseOperations';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, Outlet, useLocation } from 'react-router';
import { Alert, AppShell, Button, Link, Logo, Text, UserMenu, type AppNavGroup } from 'nekkora-lib';
import { ThemeCycleButton } from '../components/AppearanceSection';
import { isApiError } from '../api/http';
import { getMyPermissions } from '../api/permissions';
import { listDemandWorkspaces } from '../api/catalog';
import { recentOrganizations } from '../api/identity';
import type { MyPermissions, PermissionCode } from '../api/v1';
import { identityPath } from '../auth/flow';
import { OperationScopeProvider, type OperationScopeValue } from '../components/operationScope';
import { setPersistentScope } from '../admin/writeStore';
import { orgPath, shortOrganizationId } from '../auth/organization';
import { ProductFooter, ProductFooterCompact } from '../components/VersionInfo';
import { OrganizationHeldNotice } from '../components/OrganizationHeld';
import { useSession } from './session';
import { useVisibleWorkspaces, type VisibleWorkspaces } from './useVisibleWorkspaces';
import './InternalShell.css';

export type PermissionsState = { status: 'loading' } | { status: 'ready'; data: MyPermissions } | { status: 'error' };

export interface InternalArea {
  /** Nome da organização aberta: `undefined` enquanto carrega; `null` se não foi possível obtê-lo. */
  organizationName: string | null | undefined;
  permissions: PermissionsState;
  workspaces: VisibleWorkspaces;
  reloadWorkspaces: () => void;
  /** Pede a próxima página de workspaces visíveis (sob demanda, enquanto houver cursor). */
  loadMoreWorkspaces: () => void;
  /** Recomeça a lista de workspaces (nova primeira página, sem cursor) depois de continuação recusada. */
  restartWorkspaces: () => void;
  /** Lê de novo as permissões da organização (P01), por exemplo depois de uma falha (429, rede). */
  reloadPermissions: () => void;
}

const InternalContext = createContext<InternalArea | null>(null);

export function useInternalArea(): InternalArea {
  const v = useContext(InternalContext);
  if (!v) throw new Error('useInternalArea fora da área interna');
  return v;
}

const MAIN_ID = 'conteudo';

/**
 * A2 (LICENCIAMENTO-002): o cabeçalho da área é fixo (sticky) e cobre o topo do conteúdo quando a página rola até um
 * elemento — o foco no conteúdo ao navegar, um link "pular para o conteúdo", um alerta trazido à vista. A altura real do
 * cabeçalho (64 px no desktop; maior no celular e com zoom, quando ele quebra linha) vira o `scroll-padding-top` do
 * documento (InternalShell.css), medida de novo a cada mudança de tamanho. Assim o título do aviso de bloqueio, o
 * primeiro item do conteúdo, nunca fica atrás do cabeçalho.
 */
function useStickyHeaderOffset() {
  useEffect(() => {
    const bar = document.querySelector<HTMLElement>('.nk-shell__topbar');
    if (!bar) return;
    const root = document.documentElement;
    const apply = () => root.style.setProperty('--pw-topbar-height', `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    apply();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply);
    observer?.observe(bar);
    window.addEventListener('resize', apply);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', apply);
      root.style.removeProperty('--pw-topbar-height');
    };
  }, []);
}

/** Seção da área interna a que o endereço pertence (menu ativo e título do topo). */
function sectionOf(
  pathname: string,
  org: string,
): 'inicio' | 'conta' | 'execucoes' | 'workspaces' | 'agendamentos' | 'catalogo' | 'demandas' | 'pessoas' | 'workers' | 'operador' | 'licencas' | 'pedidos' | null {
  if (pathname === orgPath.home(org)) return 'inicio';
  const rest = pathname.slice(orgPath.home(org).length);
  if (rest === '/execucoes' || rest.startsWith('/execucoes/') || rest.startsWith('/execucoes-remotas/') || rest.startsWith('/execucoes-locais/')) return 'execucoes';
  if (rest === '/workspaces' || rest.startsWith('/workspaces/') || rest.startsWith('/automacoes/') || rest.startsWith('/versoes/')) return 'workspaces';
  if (rest === '/agendamentos' || rest.startsWith('/agendamentos/')) return 'agendamentos';
  if (rest === '/catalogo' || rest.startsWith('/catalogo/')) return 'catalogo';
  if (rest === '/demandas' || rest.startsWith('/demandas/')) return 'demandas';
  // PLATFORM-FLUXO-002: Membros, Convites, Clientes, Concessões e Auditoria de acessos ficam em "Pessoas e acessos"
  // (os endereços antigos redirecionam)
  if (
    rest === '/administracao/pessoas' ||
    rest.startsWith('/administracao/pessoas/') ||
    rest.startsWith('/administracao/membros') ||
    ['/administracao/convites', '/administracao/clientes', '/administracao/concessoes', '/administracao/auditoria'].includes(rest)
  )
    return 'pessoas';
  if (rest === '/workers') return 'workers';
  if (rest === '/administracao/licencas') return 'licencas';
  if (rest === '/administracao/pedidos-de-organizacao') return 'pedidos';
  if (rest === '/operador-de-licencas') return 'operador';
  if (rest === '/conta') return 'conta';
  return null;
}

/** Título da página atual, para o topo do shell. */
function titleFor(pathname: string, org: string): string {
  const rest = pathname.slice(orgPath.home(org).length);
  if (rest.startsWith('/execucoes-remotas/')) return 'Execução remota';
  if (rest.startsWith('/execucoes-locais/')) return 'Execução local';
  if (rest.startsWith('/execucoes/')) return 'Execução';
  if (rest === '/execucoes') return 'Execuções';
  if (rest === '/agendamentos' || rest.startsWith('/agendamentos/')) return 'Agendamentos';
  if (rest === '/catalogo' || rest.startsWith('/catalogo/')) return 'Catálogo';
  if (rest === '/demandas') return 'Demandas';
  if (rest.startsWith('/demandas/')) return 'Demanda';
  if (rest.startsWith('/workspaces/')) return 'Ambiente de trabalho';
  if (rest === '/workspaces') return 'Ambientes de trabalho';
  if (rest.startsWith('/automacoes/')) return 'Automação';
  if (rest.startsWith('/versoes/')) return 'Versão';
  if (rest === '/administracao/pessoas/clientes' || rest === '/administracao/clientes') return 'Clientes';
  if (rest === '/administracao/pessoas/acessos' || rest === '/administracao/concessoes' || rest === '/administracao/auditoria') return 'Acessos e histórico';
  if (rest === '/administracao/pessoas' || rest.startsWith('/administracao/membros') || rest === '/administracao/convites') return 'Pessoas e acessos';
  if (rest === '/workers') return 'Máquinas';
  if (rest === '/administracao/licencas') return 'Licenças e automações';
  if (rest === '/administracao/pedidos-de-organizacao') return 'Pedidos de organização';
  if (rest === '/operador-de-licencas') return 'Operador de licenças';
  if (rest === '/conta') return 'Minha conta';
  return 'Início';
}

/**
 * Área interna (conta `internal`): AppShell da lib + P01 + workspaces visíveis.
 *
 * - A P01 orienta a navegação organizacional e o resumo de acesso; ela só APRESENTA (cada rota autoriza no backend).
 *   Falha da P01 não bloqueia a área: as telas consultam a API, que decide.
 * - Workspaces visíveis vêm de `listWorkspaces` (paginada), nunca da P02.
 * - O menu mostra só telas implementadas (Início, Workspaces, Execuções e, pela P01, Administração). Esconder itens não
 *   substitui a autorização do backend.
 * - Conta externa nunca chega aqui (o portão da área a mantém no encaminhamento próprio, sem P01/P02).
 */
export function InternalShell() {
  const { org, me, expired, signOut, signingOut } = useSession();
  // Nome da organização aberta (PLATFORM-LOCAL-001): a sessão de organização não traz o nome (D1/D7), mas a lista da
  // identidade traz. Sem sessão de identidade (entrada antiga por organização) ou em erro, fica o identificador abreviado.
  const [orgName, setOrgName] = useState<string | null | undefined>(undefined);
  // T10 (PLATFORM-AGENT-V2-003): o identificador legível acompanha o nome (organizações de mesmo nome ficam distinguíveis)
  const [orgHandle, setOrgHandle] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setOrgName(undefined);
    setOrgHandle(null);
    recentOrganizations()
      .then((list) => {
        const found = list.organizations.find((o) => o.organizationId === org);
        if (alive) {
          setOrgName(found?.name ?? null);
          setOrgHandle(found?.handle ?? null);
        }
      })
      .catch(() => {
        if (alive) setOrgName(null);
      });
    return () => {
      alive = false;
    };
  }, [org]);
  const orgLabel = orgName ?? shortOrganizationId(org);
  const { pathname } = useLocation();
  const [permissions, setPermissions] = useState<PermissionsState>({ status: 'loading' });
  // uma pergunta por organização da sessão; qualquer recusa (404 fora da organização interna, 403 sem cadastro) = não é operador
  const [operator, setOperator] = useState(false);
  useEffect(() => {
    let alive = true;
    setOperator(false);
    void isLicenseOperator(org).then((yes) => {
      if (alive) setOperator(yes);
    });
    return () => {
      alive = false;
    };
  }, [org]);
  const generation = useRef(0);
  const { workspaces, reloadWorkspaces, loadMoreWorkspaces, restartWorkspaces } = useVisibleWorkspaces(org, expired);
  const section = sectionOf(pathname, org);
  const schedulesAvailable = me.schedulesAvailable === true;
  // CATALOGO-SALDO-001 (E1): Catálogo e Demandas só com a chave ligada na Platform; "Demandas" só para quem pode solicitar em
  // algum ambiente de trabalho (a API diz quais). Qualquer falha nessa leitura = o item não aparece (o endereço direto decide).
  const catalogAvailable = me.catalogAvailable === true;
  const [canRequestDemands, setCanRequestDemands] = useState(false);
  useEffect(() => {
    let alive = true;
    setCanRequestDemands(false);
    if (!catalogAvailable) return;
    listDemandWorkspaces(org)
      .then((r) => {
        if (alive) setCanRequestDemands(r.items.length > 0);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [org, catalogAvailable]);
  const membershipId = permissions.status === 'ready' ? permissions.data.membershipId : null;
  // registro de operações incertas: vínculo desta organização (outra pessoa ou organização não encontra o registro)
  // definido já na renderização (atribuição idempotente): os efeitos das páginas filhas rodam ANTES dos efeitos deste
  // componente e já precisam do sujeito para restaurar incertezas persistentes
  setPersistentScope(org, membershipId ? `m:${membershipId}` : null);
  useEffect(() => () => setPersistentScope(org, null), [org]);
  const operationScope = useMemo<OperationScopeValue>(() => ({ org, subject: async () => (membershipId ? `m:${membershipId}` : null) }), [org, membershipId]);

  // Navegação entre páginas (não a primeira carga, nem só a troca de filtros na query): o foco vai ao conteúdo
  // principal, para o leitor de tela e o teclado começarem pela nova página.
  const firstPath = useRef(true);
  useEffect(() => {
    if (firstPath.current) {
      firstPath.current = false;
      return;
    }
    // A2: a nova página abre do topo, logo abaixo do cabeçalho fixo (o aviso do bloqueio, quando houver, é o primeiro
    // item); o foco não rola de novo, para não alinhar o conteúdo ao topo da janela, por trás do cabeçalho
    window.scrollTo(0, 0);
    document.getElementById(MAIN_ID)?.focus({ preventScroll: true });
  }, [pathname]);
  useStickyHeaderOffset();

  const loadPermissions = useCallback(async () => {
    const gen = ++generation.current;
    setPermissions({ status: 'loading' });
    try {
      const data = await getMyPermissions(org);
      if (gen === generation.current) setPermissions({ status: 'ready', data });
    } catch (e) {
      if (gen !== generation.current) return;
      if (isApiError(e, 'unauthenticated')) return expired();
      setPermissions({ status: 'error' });
    }
  }, [org, expired]);

  useEffect(() => {
    void loadPermissions();
    return () => {
      generation.current++;
    };
  }, [loadPermissions]);

  const nav: AppNavGroup[] = [
    {
      id: 'geral',
      items: [{ id: 'inicio', label: 'Início', href: orgPath.home(org), icon: 'home', active: section === 'inicio' }],
    },
    {
      id: 'produto',
      label: 'Produto',
      items: [
        { id: 'workspaces', label: 'Ambientes de trabalho', href: orgPath.workspaces(org), icon: 'workspace', active: section === 'workspaces' },
        { id: 'execucoes', label: 'Execuções', href: orgPath.executions(org), icon: 'executions', active: section === 'execucoes' },
        // AGENDAMENTO-001: só com a chave ligada na Platform (me.schedulesAvailable); cada rota decide o acesso
        ...(schedulesAvailable
          ? [{ id: 'agendamentos', label: 'Agendamentos', href: orgPath.schedules(org), icon: 'calendar' as const, active: section === 'agendamentos' }]
          : []),
      ],
    },
    // CATALOGO-SALDO-001 (E1): catálogo (catalog.read: todos os papéis) e demandas (demand.request em algum ambiente)
    ...(catalogAvailable && permissions.status === 'ready' &&
    (permissions.data.organization.permissions.includes('catalog.read') ||
      permissions.data.allWorkspaces.permissions.includes('catalog.read') ||
      permissions.data.hasWorkspaceAssignments)
      ? [
          {
            id: 'servicos',
            label: 'Serviços Nekkora',
            items: [
              { id: 'catalogo', label: 'Catálogo', href: orgPath.catalog(org), icon: 'box' as const, active: section === 'catalogo' },
              ...(canRequestDemands
                ? [{ id: 'demandas', label: 'Demandas', href: orgPath.demands(org), icon: 'message' as const, active: section === 'demandas' }]
                : []),
            ],
          },
        ]
      : []),
    {
      id: 'execucao-local',
      label: 'Execução local',
      items: [
        // PLATFORM-FLUXO-002: o acompanhamento (antes Supervisão) ficou em Execuções, com as abas Em andamento e Histórico
        // PLATFORM-AGENT-V2-002, T07: Workers é a entrada única (a máquina vinculada é gerida na linha do Worker); /agents leva até lá.
        // R1: quem administra só Agents (agent.manage) também entra, para as ações que tinha na antiga tela de Agents.
        ...(permissions.status === 'ready' &&
        (permissions.data.organization.permissions.includes('worker.manage') || permissions.data.organization.permissions.includes('agent.manage'))
          ? [{ id: 'workers', label: 'Máquinas', href: orgPath.workers(org), icon: 'server' as const, active: section === 'workers' }]
          : []),
      ],
    },
    {
      id: 'conta',
      label: 'Conta',
      items: [{ id: 'minha-conta', label: 'Minha conta', href: orgPath.account(org), icon: 'user', active: section === 'conta' }],
    },
  ];
  // Administração (F6a-1): itens pela P01 — membros com org.manage; clientes com org.manage OU external_access.manage;
  // concessões com external_access.manage. Sem P01 (carregando ou em erro) o grupo não aparece; o endereço direto
  // continua funcionando e a API decide.
  if (permissions.status === 'ready') {
    const has = (p: PermissionCode) => permissions.data.organization.permissions.includes(p);
    const admin: AppNavGroup['items'] = [];
    // PLATFORM-FLUXO-002: Clientes, Concessões e Auditoria de acessos saíram do menu; ficam em "Pessoas e acessos"
    // ("Gerenciar clientes" e "Acessos e histórico"). Quem só gerencia acesso de clientes também chega por aqui.
    if (has('org.manage') || has('external_access.manage'))
      admin.push({
        id: 'pessoas',
        label: 'Pessoas e acessos',
        href: has('org.manage') ? orgPath.people(org) : orgPath.accessHistory(org),
        icon: 'users',
        active: section === 'pessoas',
      });
    // PLATFORM-LICENCIAMENTO-001: licenças e capacidade, e os pedidos de criação de organização feitos a esta
    if (has('org.manage'))
      admin.push({ id: 'licencas', label: 'Licenças e automações', href: orgPath.licenses(org), icon: 'key', active: section === 'licencas' });
    if (has('org.manage'))
      admin.push({ id: 'pedidos', label: 'Pedidos de organização', href: orgPath.organizationRequests(org), icon: 'building', active: section === 'pedidos' });
    if (admin.length) nav.push({ id: 'administracao', label: 'Administração', items: admin });
  }
  // PLATFORM-LICENCIAMENTO-001: a área do operador só aparece para quem a API reconhece como operador de licenças da Nekkora
  if (operator)
    nav.push({
      id: 'operacao-nekkora',
      label: 'Suporte Nekkora',
      items: [{ id: 'operador', label: 'Operador de licenças', href: orgPath.licenseOperator(org), icon: 'key', active: section === 'operador' }],
    });

  const access =
    permissions.status === 'ready'
      ? permissions.data.organization.roles.includes('ORG_ADMIN')
        ? 'Administração da organização'
        : permissions.data.hasWorkspaceAssignments
          ? 'Acesso por ambiente de trabalho'
          : 'Sem atribuições de acesso'
      : null;

  return (
    <InternalContext.Provider value={{ organizationName: orgName, permissions, workspaces, reloadWorkspaces, loadMoreWorkspaces, restartWorkspaces, reloadPermissions: loadPermissions }}>
      <OperationScopeProvider value={operationScope}>
      <AppShell
        layout="header"
        className="pw-shell"
        brand={<Logo variant="full" size={24} />}
        brandHref={orgPath.home(org)}
        linkAs={RouterLink}
        mainId={MAIN_ID}
        nav={nav}
        header={
          <Text variant="h4" as="p" className="pw-shell__title">
            {titleFor(pathname, org)}
          </Text>
        }
        actions={
          <div className="pw-shell__account">
            <span className="pw-shell__org" title={org} aria-label={`Organização aberta: ${orgLabel}${orgHandle ? ` (${orgHandle})` : ''}`}>
              {orgLabel}
              {orgHandle && <span className="pw-shell__org-handle"> · {orgHandle}</span>}
            </span>
            <ThemeCycleButton />
            {/* conta de quem está logado: nome, acesso (só informa; quem decide é a API), atalhos e sair */}
            <UserMenu
              name={me.displayName}
              accountLevel={access ?? undefined}
              accountLevelLabel="Acesso nesta organização"
              onSignOut={signingOut ? undefined : () => void signOut()}
            >
              <div className="pw-shell__menu-links">
                <Link as={RouterLink} to={orgPath.account(org)} size="sm">
                  Minha conta
                </Link>
                <Link as={RouterLink} to={identityPath.organizations} size="sm">
                  Trocar organização
                </Link>
              </div>
            </UserMenu>
          </div>
        }
        sidebarFooterCompact={<ProductFooterCompact />}
        sidebarFooter={<ProductFooter />}
      >
        {permissions.status === 'error' && (
          <Alert
            tone="warning"
            title="Não foi possível carregar suas permissões."
            action={
              <Button size="sm" variant="secondary" onClick={() => void loadPermissions()}>
                Tentar novamente
              </Button>
            }
            className="pw-shell__alert"
          >
            A navegação segue disponível; o acesso a cada tela continua sendo decidido pela API.
          </Alert>
        )}
        <OrganizationHeldNotice className="pw-shell__alert" />
        <Outlet />
      </AppShell>
      </OperationScopeProvider>
    </InternalContext.Provider>
  );
}
