import { Navigate, Outlet, Route, Routes, useParams, useSearchParams } from "react-router";
import { features } from "../config";
import { PlatformThemeProvider } from "./theme";
import { clientPath, orgPath } from "../auth/organization";
import { IdentityFlowProvider } from "../auth/flow";
import { AcceptInvitationPage } from "../identity/AcceptInvitationPage";
import { ClientAutomationPage, ClientFilesPage, ClientHomePage, ClientOrganizationPage } from "../client/ClientArea";
import {
  AccountPage,
  ActivateMfaPage,
  ProtectAccountPage,
  ReplaceFactorPage,
} from "../identity/AccountPages";
import { CreateOrganizationPage } from "../identity/CreateOrganizationPage";
import {
  OrganizationEntryPage,
  RecoverPasswordRoute,
  RootPage,
} from "../identity/EntryPages";
import { IdentityArea } from "../identity/IdentityArea";
import { LinkAccountPage } from "../identity/LinkAccountPage";
import { OrganizationsPage } from "../identity/OrganizationsPage";
import { SignupConfirmPage, SignupPage } from "../identity/SignupPages";
import {
  ForgotPasswordPage,
  ResendVerificationPage,
} from "../pages/EmailRequestPage";
import { AuthenticatedArea } from "../area/AuthenticatedArea";
import { ClientsPage } from "../pages/admin/ClientsPage";
import { GrantsPage } from "../pages/admin/GrantsPage";
import { PeopleAccessPage } from "../pages/access/PeopleAccessPage";
import { ExecutionsPage } from "../pages/ExecutionsPage";
import { AutomationDetailPage } from "../pages/product/AutomationDetailPage";
import { NewVersionPage } from "../pages/product/NewVersionPage";
import { ExecutionDetailPage } from "../pages/product/ExecutionDetailPage";
import { WorkspaceDetailPage } from "../pages/product/WorkspaceDetailPage";
import { WorkspacesPage } from "../pages/product/WorkspacesPage";
import { VersionPage } from "../pages/product/VersionPage";
import { AutomationSchedulesPage } from "../pages/schedules/AutomationSchedulesPage";
import { SchedulesPage } from "../pages/schedules/SchedulesPage";
import { CatalogPage } from "../pages/catalog/CatalogPage";
import { OfferPage } from "../pages/catalog/OfferPage";
import { DemandsPage } from "../pages/catalog/DemandsPage";
import { DemandPage } from "../pages/catalog/DemandPage";
import { NewAutomationPage } from "../pages/product/NewAutomationPage";
import { WorkersPage } from "../pages/agents/WorkersPage";
import { AgentRunPage } from "../pages/agents/supervision";
import { RemoteExecutionPage } from "../pages/agents/remoteOverview";
import { InternalHome, OrgAccountPage } from "../pages/HomePage";
import { DesktopAuthorizePage } from "../pages/DesktopAuthorizePage";
import { LoginPage } from "../pages/LoginPage";
import { MfaPage } from "../pages/MfaPage";
import { MfaSetupPage } from "../pages/MfaSetupPage";
import { ResetPasswordPage } from "../pages/ResetPasswordPage";
import {
  NoOrganizationPage,
  NotFoundInOrganizationPage,
} from "../pages/StatusPages";
import { VerifyEmailPage } from "../pages/VerifyEmailPage";
import { LicensesPage } from "../pages/licenses/LicensesPage";
import { LicenseOperatorPage } from "../pages/licenses/LicenseOperatorPage";
import { OrganizationRequestsPage } from "../pages/licenses/OrganizationRequestsPage";
import { RequestOrganizationPage } from "../identity/RequestOrganizationPage";
import { OrganizationRoute } from "./organization";

/** Endereço antigo de Agents (links e favoritos): leva à tela de Workers, que reúne todos os atos sobre a máquina. */
function AgentsToWorkers() {
  const { orgId } = useParams();
  return <Navigate to={orgPath.workers(orgId ?? "")} replace />;
}

/** Telas de entrada da identidade (mesmas páginas da entrada por organização, com o fluxo da identidade). */
/** PLATFORM-FLUXO-002: /supervisao (endereço antigo) leva a Execuções. */
function LegacyExecutionsRedirect() {
  const { orgId } = useParams();
  return <Navigate to={orgPath.executions(orgId!)} replace />;
}

/** PLATFORM-FLUXO-002: /supervisao/:id (endereço antigo) leva ao detalhe da execução do Agent anterior em Execuções. */
function LegacyAgentRunRedirect() {
  const { orgId, runId } = useParams();
  return <Navigate to={orgPath.agentRun(orgId!, runId!)} replace />;
}

/**
 * PLATFORM-FLUXO-002: Membros e Convites viraram "Pessoas e acessos". O filtro de vínculo de Membros (?estado=active…)
 * vira a situação equivalente; Convites abre a mesma página (os pendentes vêm primeiro).
 */
function LegacyMembersRedirect() {
  const { orgId } = useParams();
  const [sp] = useSearchParams();
  const out = new URLSearchParams();
  for (const e of sp.getAll('estado')) if (['pending', 'active', 'suspended', 'revoked'].includes(e)) out.append('estado', `member_${e}`);
  const q = out.toString();
  return <Navigate to={`${orgPath.people(orgId!)}${q ? `?${q}` : ''}`} replace />;
}
function LegacyInvitationsRedirect() {
  const { orgId } = useParams();
  return <Navigate to={orgPath.people(orgId!)} replace />;
}
/** Acessos de um membro (endereço antigo): a página nova com o modal "Gerenciar acessos" dele aberto. */
function LegacyMemberAccessRedirect() {
  const { orgId, userId } = useParams();
  return <Navigate to={orgPath.personAccess(orgId!, userId!)} replace />;
}

/**
 * PLATFORM-FLUXO-002 (070): endereços antigos de Clientes, Concessões e Auditoria de acessos. Os filtros que existiam
 * continuam (situação, cliente e ambiente de trabalho); o resto do endereço é descartado.
 */
/** 071: /cliente/o/:org/execucoes/... (detalhe técnico removido) → o dashboard da organização. */
function LegacyClientExecutionRedirect() {
  const { orgId = "" } = useParams();
  return <Navigate to={clientPath.organization(orgId)} replace />;
}

/** Endereço anterior de "Acessos e histórico" → as abas Compartilhamentos ou Histórico de "Pessoas e acessos", com os filtros. */
function LegacyAccessHistoryRedirect() {
  const { orgId = "" } = useParams();
  const [sp] = useSearchParams();
  const params = Object.fromEntries([...sp.keys()].filter((k) => k !== "estado").map((k) => [k, sp.get(k) ?? undefined]));
  const estado = sp.getAll("estado").map((e) => `&estado=${encodeURIComponent(e)}`).join("");
  return <Navigate to={`${orgPath.accessHistory(orgId, params)}${estado}`} replace />;
}

function LegacyClientsRedirect() {
  const { orgId = "" } = useParams();
  const [sp] = useSearchParams();
  const q = new URLSearchParams();
  for (const s of sp.getAll("estado")) q.append("estado", s);
  const rest = q.toString();
  return <Navigate to={`${orgPath.clientsManage(orgId)}${rest ? `?${rest}` : ""}`} replace />;
}

function LegacyGrantsRedirect() {
  const { orgId = "" } = useParams();
  const [sp] = useSearchParams();
  const q = new URLSearchParams();
  for (const s of sp.getAll("estado")) q.append("estado", s);
  if (sp.get("cliente")) q.set("cliente", sp.get("cliente")!);
  if (sp.get("workspace")) q.set("workspace", sp.get("workspace")!);
  const rest = q.toString();
  return <Navigate to={`${orgPath.accessHistory(orgId)}${rest ? `&${rest}` : ""}`} replace />;
}

function LegacyAuditRedirect() {
  const { orgId = "" } = useParams();
  return <Navigate to={orgPath.accessHistory(orgId, { aba: "historico" })} replace />;
}

function IdentityFlowOutlet() {
  return (
    <IdentityFlowProvider>
      <Outlet />
    </IdentityFlowProvider>
  );
}

/**
 * Duas portas de entrada, como a API:
 * - identidade Nekkora (fora de /o/{org}): cadastro, entrada geral, organizações, criação, vinculação e segurança da
 *   conta; a troca dá a sessão de organização;
 * - /o/:orgId: área da organização (sessão de organização) e a entrada antiga por conta de organização não vinculada.
 * Os caminhos dos links de e-mail são contrato da API: /cadastro/confirmar, /recuperar-senha, /o/{org}/recuperar-senha e
 * /o/{org}/convite. Nada de login corporativo nem "manter conectado".
 */
export function AppRoutes() {
  return (
    <PlatformThemeProvider>
      <Routes>
        <Route path="/" element={<RootPage />} />
        <Route element={<IdentityFlowOutlet />}>
          <Route path="/entrar" element={<LoginPage />} />
          <Route path="/entrar/verificacao" element={<MfaPage />} />
          <Route
            path="/entrar/configurar-autenticador"
            element={<MfaSetupPage />}
          />
        </Route>
        {/* entrada no aplicativo desktop (Nekkora Agent): pedido, confirmação da conta e retorno local */}
        <Route path="/entrar/aplicativo" element={<DesktopAuthorizePage />} />
        <Route path="/recuperar-senha" element={<RecoverPasswordRoute />} />
        <Route path="/cadastro" element={<SignupPage />} />
        <Route path="/cadastro/confirmar" element={<SignupConfirmPage />} />
        <Route element={<IdentityArea />}>
          <Route path="/organizacoes" element={<OrganizationsPage />} />
          <Route
            path="/organizacoes/nova"
            element={<CreateOrganizationPage />}
          />
          <Route
            path="/organizacoes/solicitar"
            element={<RequestOrganizationPage />}
          />
          <Route path="/conta" element={<AccountPage />} />
          <Route path="/conta/fator" element={<ReplaceFactorPage />} />
          <Route
            path="/conta/ativar-autenticacao"
            element={<ActivateMfaPage />}
          />
          <Route path="/conta/proteger" element={<ProtectAccountPage />} />
          <Route path="/vincular-conta" element={<LinkAccountPage />} />
          {/* PLATFORM-FLUXO-002 (070): área do cliente, pela identidade (lê só o Portal) */}
          <Route path="/cliente" element={<ClientHomePage />} />
          <Route path="/cliente/o/:orgId" element={<ClientOrganizationPage />} />
          <Route path="/cliente/o/:orgId/automacoes/:automationId" element={<ClientAutomationPage />} />
          <Route path="/cliente/o/:orgId/arquivos" element={<ClientFilesPage />} />
          {/* 071: o detalhe técnico da execução saiu da área do cliente; endereço antigo volta ao dashboard */}
          <Route path="/cliente/o/:orgId/execucoes/*" element={<LegacyClientExecutionRedirect />} />
        </Route>
        <Route path="/o/:orgId" element={<OrganizationRoute />}>
          {/* área autenticada: o portão carrega /me e só monta as rotas internas para conta interna */}
          <Route element={<AuthenticatedArea />}>
            <Route index element={<InternalHome />} />
            <Route path="conta" element={<OrgAccountPage />} />
            <Route path="execucoes" element={<ExecutionsPage />} />
            <Route
              path="execucoes/:executionId"
              element={<ExecutionDetailPage />}
            />
            <Route
              path="execucoes-remotas/:remoteExecutionId"
              element={<RemoteExecutionPage />}
            />
            <Route path="workspaces" element={<WorkspacesPage />} />
            <Route
              path="workspaces/:workspaceId"
              element={<WorkspaceDetailPage />}
            />
            <Route
              path="workspaces/:workspaceId/nova-automacao"
              element={<NewAutomationPage />}
            />
            <Route
              path="automacoes/:automationId"
              element={<AutomationDetailPage />}
            />
            <Route
              path="automacoes/:automationId/nova-versao"
              element={<NewVersionPage />}
            />
            <Route path="versoes/:versionId" element={<VersionPage />} />
            {/* AGENDAMENTO-001: Agendamentos (a API responde 404 com a chave desligada) */}
            <Route path="agendamentos" element={<SchedulesPage />} />
            <Route path="agendamentos/:automationId" element={<AutomationSchedulesPage />} />
            {/* CATALOGO-SALDO-001 (E1): Catálogo e Demandas (a API responde 404 com a chave desligada) */}
            <Route path="catalogo" element={<CatalogPage />} />
            <Route path="catalogo/:offerId" element={<OfferPage />} />
            <Route path="demandas" element={<DemandsPage />} />
            <Route path="demandas/:demandId" element={<DemandPage />} />
            {/* M4: execução local e supervisão */}
            {/* PLATFORM-AGENT-V2-002, T07: Workers é a entrada única; o endereço antigo de Agents continua levando até lá */}
            <Route path="agents" element={<AgentsToWorkers />} />
            <Route path="workers" element={<WorkersPage />} />
            <Route path="execucoes-locais/:runId" element={<AgentRunPage />} />
            {/* PLATFORM-FLUXO-002: endereços antigos de Supervisão, mantidos por redirecionamento (as permissões continuam as da tela de destino) */}
            <Route path="supervisao" element={<LegacyExecutionsRedirect />} />
            <Route path="supervisao/:runId" element={<LegacyAgentRunRedirect />} />
            {/* F6a-1: administração, só leitura; o acesso de cada tela é decidido pela API (403 → estado próprio) */}
            {/* PLATFORM-FLUXO-002: "Pessoas e acessos" (membros e convites); os endereços antigos redirecionam */}
            <Route path="administracao/pessoas" element={<PeopleAccessPage />} />
            <Route path="administracao/membros" element={<LegacyMembersRedirect />} />
            {/* PLATFORM-FLUXO-002 (070): Clientes, Concessões e Auditoria de acessos ficam em "Pessoas e acessos"; os endereços
                antigos redirecionam, conservando os filtros. As concessões por ambiente inteiro mantêm a página das decisões. */}
            <Route path="administracao/pessoas/clientes" element={<ClientsPage />} />
            <Route path="administracao/pessoas/acessos" element={<LegacyAccessHistoryRedirect />} />
            <Route path="administracao/pessoas/acessos/ambientes" element={<GrantsPage />} />
            <Route path="administracao/clientes" element={<LegacyClientsRedirect />} />
            <Route path="administracao/concessoes" element={<LegacyGrantsRedirect />} />
            {/* M2: acessos */}
            <Route path="administracao/membros/:userId" element={<LegacyMemberAccessRedirect />} />
            <Route path="administracao/convites" element={<LegacyInvitationsRedirect />} />
            <Route path="administracao/auditoria" element={<LegacyAuditRedirect />} />
            <Route path="administracao/licencas" element={<LicensesPage />} />
            <Route
              path="administracao/pedidos-de-organizacao"
              element={<OrganizationRequestsPage />}
            />
            <Route
              path="operador-de-licencas"
              element={<LicenseOperatorPage />}
            />
          </Route>
          <Route path="login" element={<LoginPage />} />
          <Route path="mfa" element={<MfaPage />} />
          <Route path="mfa/setup" element={<MfaSetupPage />} />
          <Route path="forgot-password" element={<ForgotPasswordPage />} />
          <Route path="reset-password" element={<ResetPasswordPage />} />
          {/* caminho do link do e-mail (contrato da API); reset-password fica como compatibilidade */}
          <Route path="recuperar-senha" element={<ResetPasswordPage />} />
          <Route path="entrar" element={<OrganizationEntryPage />} />
          {/* link do e-mail de convite (contrato da API): aceite pela identidade, fora da sessão de organização */}
          <Route path="convite" element={<AcceptInvitationPage />} />
          <Route path="verify-email" element={<VerifyEmailPage />} />
          {features.resendVerification && (
            <Route
              path="resend-verification"
              element={<ResendVerificationPage />}
            />
          )}
          <Route path="*" element={<NotFoundInOrganizationPage />} />
        </Route>
        <Route path="*" element={<NoOrganizationPage />} />
      </Routes>
    </PlatformThemeProvider>
  );
}
