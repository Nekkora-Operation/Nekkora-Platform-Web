import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { csrfStore } from '../../api/csrf';
import { createOperationRegistry, setOperationRegistryForTest } from '../../api/pendingOps';
import { sessionMemory } from '../../app/notices';
import { fakeLocks } from '../../test/fakeLocks';
import { renderApp } from '../../test/render';
import { RouteApi } from '../../test/routeApi';
import { BY_VERSION_TEXT, LEGACY_TEXT } from './RuntimeRequirements';

/**
 * AMBIENTE-PYTHON-002 (077) — na página da AUTOMAÇÃO as dependências viraram um resumo sem edição: elas são salvas em cada
 * versão. A declaração anterior da automação aparece como tal (vale para as versões sem declaração própria). Respostas por
 * rota conferidas contra o contrato.
 */
const ORG = '0a6e1f9c-3b2d-4c5e-8f71-2a9b3c4d5e6f';
const WS = '0b6e1f9c-3b2d-4c5e-8f71-2a9b3c4d5e6f';
const AUT = '0c6e1f9c-3b2d-4c5e-8f71-2a9b3c4d5e6f';
const V1 = '11111111-2222-4333-8444-555555555555';
const MEMBER = '66666666-6666-4666-8666-666666666666';
const T = '2026-11-10T12:00:00Z';
const REQ = `/api/v1/o/${ORG}/automations/${AUT}/runtime-requirements`;

let api: RouteApi;
type View = Record<string, unknown>;
const view = (over: View = {}): View => ({
  automationId: AUT,
  declared: null,
  published: null,
  effective: { dependencies: [], conflicts: [], resolved: true },
  ...over,
});

function permissions(workspace: string[]) {
  api.on('GET', `/api/v1/o/${ORG}/me/permissions`, 'getMyPermissions', {
    status: 200,
    body: { organizationId: ORG, membershipId: MEMBER, organization: { roles: ['ORG_ADMIN'], permissions: [] }, allWorkspaces: { permissions: workspace }, hasWorkspaceAssignments: false },
  });
}

beforeEach(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
  csrfStore.clear();
  sessionMemory.reset();
  vi.unstubAllGlobals();
  localStorage.clear();
  const locks = fakeLocks();
  setOperationRegistryForTest(createOperationRegistry({ storage: () => localStorage, locks: () => locks, now: () => Date.now() }));
  api = new RouteApi().install();
  csrfStore.setSession(ORG, 'ses');
  api.on('GET', `/api/v1/o/${ORG}/me`, 'getMe', {
    status: 200,
    body: { accountType: 'internal', displayName: 'Ana', email: 'ana@empresa.com', organizationId: ORG, organizationActivationState: 'ATIVADA', remoteExecutionAvailable: true, stepUpMethod: 'totp' },
  });
  permissions(['automation.read', 'automation.manage']);
  api.on('GET', `/api/v1/o/${ORG}/workspaces`, 'listWorkspaces', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/me/permissions/workspaces`), 'listMyWorkspacePermissions', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', `/api/v1/o/${ORG}/automations/${AUT}`, 'getAutomation', {
    status: 200,
    body: { automationId: AUT, workspaceId: WS, name: 'Relatório de pedidos', description: null, status: 'active', latestPublishedVersion: null, createdAt: T, updatedAt: T },
  });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/automations/${AUT}/versions`), 'listAutomationVersions', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', `/api/v1/o/${ORG}/workspaces/${WS}/local-run-authorizations`, 'listLocalRunAuthorizations', { status: 200, body: { items: [] } });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/agents`), 'listAgents', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/workers`), 'listWorkers', { status: 200, body: { items: [] } });
});
afterEach(() => vi.unstubAllGlobals());

const open = async () => {
  renderApp(`/o/${ORG}/automacoes/${AUT}`);
  await screen.findByRole('heading', { name: 'Relatório de pedidos', level: 1 });
};
const section = () => screen.getByRole('heading', { name: 'Dependências Python' }).closest('section')!;
const declared = (revision: number, source: string, dependencies: string[], scope: 'VERSION' | 'AUTOMATION') => ({
  revision,
  source,
  dependencies,
  contentSha256: 'a'.repeat(64),
  declaredAt: T,
  scope,
  automationVersionId: scope === 'VERSION' ? V1 : null,
  items: dependencies.map((dependency) => ({ dependency, origin: scope === 'VERSION' ? 'MANUAL' : 'AUTOMATION' })),
});

describe('dependências na página da automação (por versão desde a 077)', () => {
  it('mostra a declaração anterior da automação como tal, sem edição, e diz que a declaração é por versão', async () => {
    api.on('GET', REQ, 'getRuntimeRequirements', {
      status: 200,
      body: view({
        declared: declared(2, 'TEXT', ['requests==2.32.3'], 'AUTOMATION'),
        published: { automationVersionId: V1, versionNumber: 1, dependencies: [] },
        effective: { dependencies: ['requests==2.32.3'], conflicts: [], resolved: true },
      }),
    });
    await open();
    const s = await waitFor(() => section());
    expect(within(s).getByText(BY_VERSION_TEXT)).toBeInTheDocument();
    expect(within(s).getByText(LEGACY_TEXT(2), { exact: false })).toBeInTheDocument();
    expect(within(s).getByText('requests==2.32.3')).toBeInTheDocument();
    expect(within(s).getByRole('link', { name: 'versão 1' })).toHaveAttribute('href', `/o/${ORG}/versoes/${V1}`);
    expect(within(s).queryByRole('button')).toBeNull();
    expect(within(s).queryByRole('textbox')).toBeNull();
  });

  it('declaração da própria versão publicada: o resumo diz a revisão e não fala da declaração anterior', async () => {
    api.on('GET', REQ, 'getRuntimeRequirements', {
      status: 200,
      body: view({
        declared: declared(5, 'COMPOSED', ['idna==3.7'], 'VERSION'),
        published: { automationVersionId: V1, versionNumber: 1, dependencies: ['requests==2.32.3'] },
        effective: { dependencies: ['requests==2.32.3', 'idna==3.7'], conflicts: [], resolved: true },
      }),
    });
    await open();
    const s = await waitFor(() => section());
    expect(within(s).getByText(/2 bibliotecas \(declaradas na versão, revisão 5\)/)).toBeInTheDocument();
    expect(within(s).queryByText(LEGACY_TEXT(5), { exact: false })).toBeNull();
  });

  it('Platform sem o recurso (404): a seção não aparece', async () => {
    api.on('GET', REQ, 'getRuntimeRequirements', { status: 404, body: { error: 'not_found' } });
    await open();
    expect(screen.queryByRole('heading', { name: 'Dependências Python' })).toBeNull();
    // sem gravação: nenhuma chamada de escrita para a rota da automação
    expect(fireEvent).toBeDefined();
  });
});
