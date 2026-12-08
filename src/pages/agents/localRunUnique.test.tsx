import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { csrfStore } from '../../api/csrf';
import { createOperationRegistry, setOperationRegistryForTest } from '../../api/pendingOps';
import { sessionMemory } from '../../app/notices';
import { fakeLocks } from '../../test/fakeLocks';
import { renderApp } from '../../test/render';
import { RouteApi } from '../../test/routeApi';

/**
 * PLATFORM-FLUXO-002 — as autorizações de execução e de monitoramento deixam de ser criadas à mão nas páginas da automação e
 * da versão: a ativação (Administração › Licenças e automações) as emite. As páginas continuam LISTANDO as autorizações, com
 * a validade, "Executar" (pedido ao Agent anterior) e "Revogar", e dizem onde a ativação é feita. AUTOMACAO-UI-001: na
 * automação, o monitoramento fica no diálogo "Detalhes da automação". A regra de uma vigente por
 * escopo (033) continua no servidor (AutorizacaoVigenteUnicaIT). Respostas por rota conferidas contra o contrato.
 */
const ORG = '0a6e1f9c-3b2d-4c5e-8f71-2a9b3c4d5e6f';
const WS = '5d6e7f80-1a2b-4c3d-8e4f-9a0b1c2d3e4f';
const AUT = '7f8091a2-3b4c-4d5e-8f60-718293a4b5c6';
const V1 = '11111111-2222-4333-8444-555555555555';
const W1 = '21111111-2222-4333-8444-555555555555';
const W2 = '31111111-2222-4333-8444-555555555555';
const A1 = '41111111-2222-4333-8444-555555555555';
const T = '2026-11-10T12:00:00Z';
const LIST = `/api/v1/o/${ORG}/workspaces/${WS}/local-run-authorizations`;
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

type Auth = Record<string, unknown>;
const monitor = (over: Auth = {}): Auth => ({
  authorizationId: A1,
  workspaceId: WS,
  workerId: W1,
  automationId: AUT,
  automationVersionId: null,
  packageFingerprint: null,
  packageFingerprintRule: null,
  sourceKind: 'EXTERNAL_MONITORED',
  grantedAt: T,
  validUntil: future(20),
  revokedAt: null,
  ...over,
});

let api: RouteApi;
let authorizations: Auth[];
const worker = (id: string, name: string) => ({
  workerId: id,
  name,
  status: 'ACTIVE',
  agentId: null,
  agentName: null,
  agentStatus: null,
  agentVersion: null,
  installationId: null,
  lastHeartbeatAt: null,
  connectivity: null,
  credentialExpiresAt: null,
  workspaceIds: [WS],
});

beforeEach(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  csrfStore.clear();
  sessionMemory.reset();
  vi.unstubAllGlobals();
  localStorage.clear();
  const locks = fakeLocks();
  setOperationRegistryForTest(createOperationRegistry({ storage: () => localStorage, locks: () => locks, now: () => Date.now() }));
  authorizations = [];
  api = new RouteApi().install();
  csrfStore.setSession(ORG, 'ses');
  api.on('GET', `/api/v1/o/${ORG}/me`, 'getMe', {
    status: 200,
    body: { accountType: 'internal', displayName: 'Ana', email: 'ana@empresa.com', organizationId: ORG, organizationActivationState: 'ATIVADA', stepUpMethod: 'totp' },
  });
  api.on('GET', `/api/v1/o/${ORG}/me/permissions`, 'getMyPermissions', {
    status: 200,
    body: {
      organizationId: ORG,
      membershipId: V1,
      organization: { roles: ['ORG_ADMIN'], permissions: ['org.manage', 'worker.manage'] },
      allWorkspaces: { permissions: ['automation.read', 'automation.execute', 'automation.manage', 'automation.publish'] },
      hasWorkspaceAssignments: false,
    },
  });
  api.on('GET', `/api/v1/o/${ORG}/workspaces`, 'listWorkspaces', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/me/permissions/workspaces`), 'listMyWorkspacePermissions', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', `/api/v1/o/${ORG}/automations/${AUT}`, 'getAutomation', {
    status: 200,
    body: { automationId: AUT, workspaceId: WS, name: 'Relatório de pedidos', description: null, status: 'active', latestPublishedVersion: null, createdAt: T, updatedAt: T },
  });
  api.on('GET', `/api/v1/o/${ORG}/automations/${AUT}/versions`, 'listAutomationVersions', {
    status: 200,
    body: { items: [{ automationVersionId: V1, versionNumber: 1, status: 'published', publishedAt: T, createdAt: T }], nextCursor: null },
  });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/automations/${AUT}/execution-summary`), 'getAutomationExecutionSummary', {
    status: 200,
    body: {
      automationId: AUT,
      from: T,
      to: T,
      period: { total: 0, succeeded: 0, noErrorSignaled: 0, failed: 0, unconfirmed: 0, cancelled: 0, notStarted: 0, inProgress: 0 },
      inProgressNow: { total: 0, running: 0, waiting: 0 },
      lastExecution: null,
    },
  });
  api.on('GET', LIST, 'listLocalRunAuthorizations', () => ({ status: 200, body: { items: authorizations } }));
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/agents`), 'listAgents', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/workers`), 'listWorkers', { status: 200, body: { items: [worker(W1, 'Estação fiscal'), worker(W2, 'Estação 2')] } });
});
afterEach(() => vi.unstubAllGlobals());

const posts = () => api.sent('POST', LIST);

/** Página da automação: o monitoramento fica no diálogo "Detalhes da automação" (AUTOMACAO-UI-001), lido só com ele aberto. */
async function openDetails() {
  renderApp(`/o/${ORG}/automacoes/${AUT}`);
  await screen.findByRole('heading', { level: 1, name: 'Relatório de pedidos' });
  await screen.findByRole('region', { name: 'Versões da automação' });
  expect(api.sent('GET', LIST)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Detalhes' }));
  const dialog = await screen.findByRole('dialog', { name: 'Detalhes da automação' });
  await within(dialog).findByRole('heading', { name: 'Monitoramento externo' });
  return dialog;
}

describe('FLUXO-002: sem criação manual de autorizações', () => {
  it('automação: não oferece "Autorizar monitoramento"; diz que a ativação libera e leva a Licenças e automações', async () => {
    authorizations = [monitor()];
    const dialog = await openDetails();
    expect(within(dialog).getByText(/O monitoramento é liberado pela ativação da automação/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Autorizar monitoramento' })).toBeNull();
    expect(screen.queryByLabelText(/Máquina autorizada neste ambiente de trabalho/)).toBeNull();
    expect(within(dialog).getByRole('link', { name: 'Abrir Licenças e automações' })).toHaveAttribute('href', `/o/${ORG}/administracao/licencas`);
    // a lista continua: a vigente aparece com a validade e pode ser revogada
    const list = await within(dialog).findByRole('list', { name: 'Autorizações de monitoramento' });
    expect(within(list).getByText('Vigente')).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: /Revogar/ })).toBeInTheDocument();
    // o identificador para o comando vincular do Agent continua à vista
    expect(within(dialog).getByText(AUT)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it('quem não administra a organização: o aviso fica, sem o atalho para uma página que não pode abrir', async () => {
    api.on('GET', `/api/v1/o/${ORG}/me/permissions`, 'getMyPermissions', {
      status: 200,
      body: {
        organizationId: ORG,
        membershipId: V1,
        organization: { roles: [], permissions: [] },
        allWorkspaces: { permissions: ['automation.read', 'automation.execute'] },
        hasWorkspaceAssignments: false,
      },
    });
    authorizations = [monitor()];
    const dialog = await openDetails();
    expect(within(dialog).getByText(/O monitoramento é liberado pela ativação da automação/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Abrir Licenças e automações' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Autorizar monitoramento' })).toBeNull();
  });

  it('Revogar fecha os detalhes e abre a confirmação reforçada; cancelar devolve o foco a "Detalhes"', async () => {
    authorizations = [monitor()];
    const dialog = await openDetails();
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Revogar o monitoramento na máquina Estação fiscal' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Revogar esta autorização?' });
    expect(screen.queryByRole('dialog', { name: 'Detalhes da automação' })).toBeNull();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Revogar esta autorização?' })).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Detalhes' })).toHaveFocus());
    expect(posts()).toHaveLength(0);
  });

  it('quem não pode executar vê as autorizações, sem "Revogar"', async () => {
    api.on('GET', `/api/v1/o/${ORG}/me/permissions`, 'getMyPermissions', {
      status: 200,
      body: {
        organizationId: ORG,
        membershipId: V1,
        organization: { roles: [], permissions: [] },
        allWorkspaces: { permissions: ['automation.read'] },
        hasWorkspaceAssignments: false,
      },
    });
    authorizations = [monitor()];
    const dialog = await openDetails();
    const list = await within(dialog).findByRole('list', { name: 'Autorizações de monitoramento' });
    expect(within(list).getByText('Vigente')).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: /Revogar/ })).toBeNull();
  });
});

describe('A1: máquinas e Agents só são lidos quando a seção os usa', () => {
  it('sem autorização na lista: nenhuma leitura de máquinas nem de Agents', async () => {
    authorizations = [];
    const dialog = await openDetails();
    expect(await within(dialog).findByText('Esta automação ainda não tem monitoramento autorizado.')).toBeInTheDocument();
    expect(api.sent('GET', LIST).length).toBeGreaterThan(0);
    expect(api.sent('GET', /\/workers$/)).toHaveLength(0);
    expect(api.sent('GET', /\/agents$/)).toHaveLength(0);
  });

  it('com autorização: os nomes das máquinas são lidos e aparecem na lista', async () => {
    authorizations = [monitor()];
    const dialog = await openDetails();
    const list = await within(dialog).findByRole('list', { name: 'Autorizações de monitoramento' });
    expect(await within(list).findByText(/Máquina Estação fiscal/)).toBeInTheDocument();
    expect(api.sent('GET', /\/workers$/).length).toBeGreaterThan(0);
    // monitoramento não tem "Executar": os Agents continuam sem leitura
    expect(api.sent('GET', /\/agents$/)).toHaveLength(0);
  });
});
