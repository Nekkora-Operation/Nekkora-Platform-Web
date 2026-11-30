import axe from 'axe-core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { csrfStore } from '../../api/csrf';
import { createOperationRegistry, setOperationRegistryForTest } from '../../api/pendingOps';
import { sessionMemory } from '../../app/notices';
import { fakeLocks } from '../../test/fakeLocks';
import { renderApp } from '../../test/render';
import { RouteApi, type Call } from '../../test/routeApi';
import { DEPS } from './VersionDependencies';

/**
 * AMBIENTE-PYTHON-002 — seção "Dependências Python" da página da versão. As do pacote ficam fixas; o requirements.txt do
 * pacote aparece com o que foi lido; importar e incluir passam por uma prévia da API (lista final, motivo por linha) e
 * nada muda até confirmar; editar e remover só as acrescentadas; salvar cria a revisão da versão e avisa das máquinas que
 * vão precisar de novo aceite; outra pessoa salvando antes não apaga o que está na tela. Respostas conferidas contra o
 * contrato (modo estrito).
 */
const ORG = '0a6e1f9c-3b2d-4c5e-8f71-2a9b3c4d5e6f';
const VERSION = '22222222-3333-4444-8555-666666666666';
const AUT = '7f8091a2-3b4c-4d5e-8f60-718293a4b5c6';
const WS = '5d6e7f80-1a2b-4c3d-8e4f-9a0b1c2d3e4f';
const AGENT = '33333333-4444-4555-8666-777777777777';
const SHA = 'a'.repeat(64);
const T = '2026-11-30T10:00:00Z';
const REQ = `/api/v1/o/${ORG}/automation-versions/${VERSION}/runtime-requirements`;

let api: RouteApi;
type Item = { dependency: string; origin: 'PACKAGE_FILE' | 'IMPORT' | 'MANUAL' | 'AUTOMATION' };

function version(status: 'DRAFT' | 'PUBLISHED' = 'DRAFT') {
  return {
    automationVersionId: VERSION,
    automationId: AUT,
    workspaceId: WS,
    versionNumber: 3,
    status,
    runtime: 'python3.12',
    entrypoint: 'main.py',
    arguments: [],
    artifactReference: null,
    artifact: {
      artifactId: VERSION,
      sha256: SHA,
      sizeBytes: 2048,
      fingerprintRule: 'nekkora-agent/external-python-fingerprint/1',
      fingerprint: 'b'.repeat(64),
      filesCount: 3,
      manifestVersion: '1.0.0',
      framework: null,
      executionMode: null,
      declaredGenerator: null,
      provenance: 'DECLARED',
      receivedAt: T,
      packageKind: 'EXTERNAL_PYTHON',
      packageName: 'conciliacao',
      packageVersion: '1.0.0',
      pythonRequirement: '>=3.11',
      dependencies: ['requests==2.32.3'],
    },
    agentPackage: { fingerprintRule: 'nekkora-agent/external-python-fingerprint/1', fingerprint: 'b'.repeat(64) },
    createdAt: T,
    publishedAt: status === 'PUBLISHED' ? T : null,
    publishedByMembershipId: status === 'PUBLISHED' ? VERSION : null,
  };
}

const fileLine = (number: number, text: string, kind: string, problem: boolean, dependency: string | null) => ({ number, text, kind, problem, dependency });

function view(over: Record<string, unknown> = {}) {
  return {
    automationId: AUT,
    automationVersionId: VERSION,
    versionNumber: 3,
    versionStatus: 'DRAFT',
    hasPackage: true,
    packageDependencies: ['requests==2.32.3'],
    packageFile: {
      status: 'FOUND',
      sha256: SHA,
      lines: [
        fileLine(1, 'requests==2.32.3', 'EXACT', false, 'requests==2.32.3'),
        fileLine(2, 'python-dateutil==2.9.0.post0', 'EXACT', false, 'python-dateutil==2.9.0.post0'),
        fileLine(4, 'numpy>=2', 'RANGE', true, null),
      ],
      dependencies: ['requests==2.32.3', 'python-dateutil==2.9.0.post0'],
      resolved: false,
      truncated: false,
      notInList: ['python-dateutil==2.9.0.post0'],
      conflicts: [],
    },
    declared: null,
    effective: { dependencies: ['requests==2.32.3'], conflicts: [], resolved: true },
    acceptedMachines: [],
    ...over,
  };
}

const declared = (revision: number, items: Item[], scope: 'VERSION' | 'AUTOMATION' = 'VERSION') => ({
  revision,
  source: scope === 'VERSION' ? 'COMPOSED' : 'TEXT',
  dependencies: items.map((i) => i.dependency),
  contentSha256: 'c'.repeat(64),
  declaredAt: T,
  scope,
  automationVersionId: scope === 'VERSION' ? VERSION : null,
  items,
});

const previewLine = (number: number, text: string, kind: string, dependency: string | null, outcome: string, conflictsWith: string | null = null) => ({
  number,
  text,
  kind,
  dependency,
  outcome,
  conflictsWith,
});

function permissions(workspace: string[]) {
  api.on('GET', `/api/v1/o/${ORG}/me/permissions`, 'getMyPermissions', {
    status: 200,
    body: { organizationId: ORG, membershipId: VERSION, organization: { roles: ['ORG_ADMIN'], permissions: [] }, allWorkspaces: { permissions: workspace }, hasWorkspaceAssignments: false },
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
    body: { accountType: 'internal', displayName: 'Ana', email: 'ana@empresa.com', organizationId: ORG, organizationActivationState: 'ATIVADA', stepUpMethod: 'totp' },
  });
  permissions(['automation.read', 'automation.manage', 'automation.publish']);
  api.on('GET', `/api/v1/o/${ORG}/workspaces`, 'listWorkspaces', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/me/permissions/workspaces`), 'listMyWorkspacePermissions', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', `/api/v1/o/${ORG}/automations/${AUT}`, 'getAutomation', {
    status: 200,
    body: { automationId: AUT, workspaceId: WS, name: 'Conciliação', description: null, status: 'active', latestPublishedVersion: null, createdAt: T, updatedAt: T },
  });
  api.on('GET', `/api/v1/o/${ORG}/automation-versions/${VERSION}`, 'getAutomationVersion', { status: 200, body: version() });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/workspaces/${WS}/local-run-authorizations`), 'listLocalRunAuthorizations', { status: 200, body: { items: [], nextCursor: null } });
});

const open = async () => {
  renderApp(`/o/${ORG}/versoes/${VERSION}`);
  const h = await screen.findByRole('heading', { name: DEPS.TITLE });
  return h.closest('section')!;
};
const puts = () => api.sent('PUT', REQ);
const previews = () => api.sent('POST', `${REQ}/preview`);
const rowsOf = (s: HTMLElement) =>
  within(within(s).getByRole('region', { name: 'Bibliotecas desta versão' }))
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).getAllByRole('cell').slice(0, 3).map((c) => c.textContent).join(' | '));

describe('Dependências Python da versão', () => {
  it('mostra as fixas do pacote, o requirements.txt lido (com a linha e o motivo) e adota as do arquivo por uma prévia', async () => {
    api.on('GET', REQ, 'getVersionRuntimeRequirements', { status: 200, body: view() });
    api.on('POST', `${REQ}/preview`, 'previewVersionRuntimeRequirements', {
      status: 200,
      body: {
        lines: [previewLine(1, 'python-dateutil==2.9.0.post0', 'EXACT', 'python-dateutil==2.9.0.post0', 'ADDED')],
        items: [{ dependency: 'python-dateutil==2.9.0.post0', origin: 'PACKAGE_FILE' }],
        resolved: true,
      },
    });
    const s = await open();
    expect(within(s).getByText(DEPS.FILE_FOUND(2))).toBeInTheDocument();
    expect(within(s).getByText(/Linha 4:/)).toHaveTextContent('Faixa de versões');
    expect(rowsOf(s)).toEqual(['requests | 2.32.3 | Pacote (fixa)']);
    expect(within(s).getByText(DEPS.NOT_DECLARED)).toBeInTheDocument();
    fireEvent.click(within(s).getByRole('button', { name: DEPS.FILE_ADOPT }));
    const dialog = await screen.findByRole('dialog', { name: 'Adicionar do requirements.txt do pacote' });
    await within(dialog).findByText('Entra na lista');
    expect(previews()[0].body).toEqual({ current: [], text: 'python-dateutil==2.9.0.post0', mode: 'ADD', origin: 'PACKAGE_FILE' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(rowsOf(s)).toEqual(['requests | 2.32.3 | Pacote (fixa)', 'python-dateutil | 2.9.0.post0 | Arquivo do pacote']));
    expect(within(s).getByText(DEPS.UNSAVED)).toBeInTheDocument();
    expect(puts()).toHaveLength(0);

    api.on('PUT', REQ, 'declareVersionRuntimeRequirements', {
      status: 201,
      body: view({ declared: declared(4, [{ dependency: 'python-dateutil==2.9.0.post0', origin: 'PACKAGE_FILE' }]) }),
    });
    fireEvent.click(within(s).getByRole('button', { name: DEPS.SAVE(3) }));
    await within(s).findByText(DEPS.SAVED(3, 4));
    expect(puts()[0].body).toEqual({ items: [{ dependency: 'python-dateutil==2.9.0.post0', origin: 'PACKAGE_FILE' }] });
    expect(within(s).queryByText(DEPS.UNSAVED)).toBeNull();
  });

  it('incluir: a prévia da API decide; conflito com a fixa do pacote explica que é preciso outro pacote e a lista não muda', async () => {
    api.on('GET', REQ, 'getVersionRuntimeRequirements', { status: 200, body: view({ packageFile: { ...view().packageFile, status: 'ABSENT', lines: [], dependencies: [], notInList: [], resolved: false } }) });
    api.on('POST', `${REQ}/preview`, 'previewVersionRuntimeRequirements', (call: Call) => {
      const text = (call.body as { text: string }).text;
      if (text.startsWith('requests'))
        return { status: 200, body: { lines: [previewLine(1, text, 'EXACT', text, 'CONFLICT_PACKAGE', 'requests==2.32.3')], items: [], resolved: false } };
      return { status: 200, body: { lines: [previewLine(1, text, 'EXACT', text, 'ADDED')], items: [{ dependency: text, origin: 'MANUAL' }], resolved: true } };
    });
    const s = await open();
    expect(within(s).getByText(DEPS.FILE_ABSENT)).toBeInTheDocument();
    fireEvent.change(within(s).getByLabelText(DEPS.LIB), { target: { value: 'requests' } });
    fireEvent.change(within(s).getByLabelText(DEPS.VER), { target: { value: '2.31.0' } });
    fireEvent.click(within(s).getByRole('button', { name: 'Incluir biblioteca' }));
    expect(await within(s).findByText(/O pacote fixa requests==2.32.3: para mudar, gere um pacote novo/)).toBeInTheDocument();
    expect(rowsOf(s)).toEqual(['requests | 2.32.3 | Pacote (fixa)']);
    // sem versão: a tela pede antes de chamar a API
    fireEvent.change(within(s).getByLabelText(DEPS.LIB), { target: { value: 'idna' } });
    fireEvent.change(within(s).getByLabelText(DEPS.VER), { target: { value: '' } });
    fireEvent.click(within(s).getByRole('button', { name: 'Incluir biblioteca' }));
    expect(await within(s).findByText(DEPS.NEED_BOTH)).toBeInTheDocument();
    expect(previews()).toHaveLength(1);
    fireEvent.change(within(s).getByLabelText(DEPS.VER), { target: { value: '3.7' } });
    fireEvent.click(within(s).getByRole('button', { name: 'Incluir biblioteca' }));
    await waitFor(() => expect(rowsOf(s)).toEqual(['requests | 2.32.3 | Pacote (fixa)', 'idna | 3.7 | Edição manual']));
  });

  it('importar: prévia com o motivo por linha, linha inválida bloqueia, substituir pede outra prévia e cancelar não muda nada', async () => {
    api.on('GET', REQ, 'getVersionRuntimeRequirements', {
      status: 200,
      body: view({ declared: declared(2, [{ dependency: 'idna==3.7', origin: 'MANUAL' }]) }),
    });
    api.on('POST', `${REQ}/preview`, 'previewVersionRuntimeRequirements', (call: Call) => {
      const b = call.body as { mode: string };
      return b.mode === 'ADD'
        ? {
            status: 200,
            body: {
              lines: [previewLine(1, 'six==1.17.0', 'EXACT', 'six==1.17.0', 'ADDED'), previewLine(2, 'numpy>=2', 'RANGE', null, 'INVALID')],
              items: [{ dependency: 'idna==3.7', origin: 'MANUAL' }, { dependency: 'six==1.17.0', origin: 'IMPORT' }],
              resolved: false,
            },
          }
        : {
            status: 200,
            body: { lines: [previewLine(1, 'six==1.17.0', 'EXACT', 'six==1.17.0', 'ADDED')], items: [{ dependency: 'six==1.17.0', origin: 'IMPORT' }], resolved: true },
          };
    });
    const s = await open();
    const input = s.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['six==1.17.0\nnumpy>=2\n'], 'requirements.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });
    const dialog = await screen.findByRole('dialog', { name: 'Importar requirements.txt' });
    await within(dialog).findByText(/Faixa de versões/);
    expect(within(dialog).getByText('A importação não pode ser confirmada')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Confirmar' })).toBeDisabled();
    expect(previews()[0].body).toMatchObject({ mode: 'ADD', origin: 'IMPORT', current: [{ dependency: 'idna==3.7', origin: 'MANUAL' }] });
    fireEvent.click(within(dialog).getByLabelText('Substituir bibliotecas adicionadas na Platform'));
    await waitFor(() => expect(previews()).toHaveLength(2));
    expect(previews()[1].body).toMatchObject({ mode: 'REPLACE' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Confirmar' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rowsOf(s)).toEqual(['requests | 2.32.3 | Pacote (fixa)', 'idna | 3.7 | Edição manual']);
    expect(within(s).queryByText(DEPS.UNSAVED)).toBeNull();
    expect(puts()).toHaveLength(0);
  });

  it('editar e remover só as acrescentadas; descartar volta ao salvo; outra pessoa salvando antes não apaga a tela', async () => {
    api.on('GET', REQ, 'getVersionRuntimeRequirements', () => ({
      status: 200,
      body: view({
        declared: puts().length === 0 ? declared(2, [{ dependency: 'idna==3.7', origin: 'MANUAL' }, { dependency: 'six==1.17.0', origin: 'IMPORT' }]) : declared(5, [{ dependency: 'pytz==2025.2', origin: 'MANUAL' }]),
      }),
    }));
    api.on('POST', `${REQ}/preview`, 'previewVersionRuntimeRequirements', (call: Call) => {
      const b = call.body as { text: string; current: Item[] };
      return { status: 200, body: { lines: [previewLine(1, b.text, 'EXACT', b.text, 'ADDED')], items: [...b.current, { dependency: b.text, origin: 'MANUAL' }], resolved: true } };
    });
    const s = await open();
    expect(within(s).queryByRole('button', { name: 'Editar requests==2.32.3' })).toBeNull();
    fireEvent.click(within(s).getByRole('button', { name: 'Editar idna==3.7' }));
    fireEvent.change(within(s).getByLabelText(`${DEPS.VER} (editando)`), { target: { value: '3.8' } });
    fireEvent.click(within(s).getByRole('button', { name: 'Aplicar' }));
    await waitFor(() => expect(rowsOf(s)).toEqual(['requests | 2.32.3 | Pacote (fixa)', 'idna | 3.8 | Edição manual', 'six | 1.17.0 | Importação']));
    fireEvent.click(within(s).getByRole('button', { name: 'Remover six==1.17.0' }));
    expect(rowsOf(s)).toEqual(['requests | 2.32.3 | Pacote (fixa)', 'idna | 3.8 | Edição manual']);
    fireEvent.click(within(s).getByRole('button', { name: DEPS.DISCARD }));
    expect(rowsOf(s)).toEqual(['requests | 2.32.3 | Pacote (fixa)', 'idna | 3.7 | Edição manual', 'six | 1.17.0 | Importação']);

    // de novo: remove e tenta salvar quando outra pessoa já salvou
    fireEvent.click(within(s).getByRole('button', { name: 'Remover six==1.17.0' }));
    api.on('PUT', REQ, 'declareVersionRuntimeRequirements', { status: 409, body: { error: 'conflict', reason: 'runtime_requirements_changed' } });
    fireEvent.click(within(s).getByRole('button', { name: DEPS.SAVE(3) }));
    await within(s).findByText(DEPS.CHANGED);
    expect(puts()[0].body).toEqual({ items: [{ dependency: 'idna==3.7', origin: 'MANUAL' }], expectedRevision: 2 });
    expect(rowsOf(s)).toEqual(['requests | 2.32.3 | Pacote (fixa)', 'idna | 3.7 | Edição manual']);
    expect(within(s).getByText(DEPS.UNSAVED)).toBeInTheDocument();
  });

  it('declaração anterior da automação e máquinas com aceite: a tela diz o que acontece ao salvar', async () => {
    api.on('GET', REQ, 'getVersionRuntimeRequirements', {
      status: 200,
      body: view({
        versionStatus: 'PUBLISHED',
        declared: declared(1, [{ dependency: 'idna==3.7', origin: 'AUTOMATION' }], 'AUTOMATION'),
        acceptedMachines: [{ agentId: AGENT, name: 'Estação Fiscal' }],
      }),
    });
    api.on('GET', `/api/v1/o/${ORG}/automation-versions/${VERSION}`, 'getAutomationVersion', { status: 200, body: version('PUBLISHED') });
    api.on('GET', new RegExp(`/api/v1/o/${ORG}/workspaces/${WS}/remote-executions`), 'listRemoteExecutions', { status: 200, body: { items: [], nextCursor: null } });
    const s = await open();
    expect(within(s).getByText(DEPS.LEGACY(1))).toBeInTheDocument();
    expect(rowsOf(s)).toContain('idna | 3.7 | Declaração anterior da automação');
    fireEvent.click(within(s).getByRole('button', { name: 'Remover idna==3.7' }));
    expect(within(s).getByText(DEPS.NEW_ACCEPT('Estação Fiscal'))).toBeInTheDocument();
  });

  it('sem permissão de gerenciar: lê, sem botões de alterar', async () => {
    permissions(['automation.read']);
    api.on('GET', REQ, 'getVersionRuntimeRequirements', { status: 200, body: view({ declared: declared(2, [{ dependency: 'idna==3.7', origin: 'MANUAL' }]) }) });
    const s = await open();
    await waitFor(() => expect(within(s).getByText(DEPS.READ_ONLY)).toBeInTheDocument());
    expect(within(s).queryByRole('button', { name: DEPS.IMPORT })).toBeNull();
    expect(within(s).queryByRole('button', { name: /Remover/ })).toBeNull();
    expect(within(s).queryByRole('button', { name: DEPS.FILE_ADOPT })).toBeNull();
  });

  it('acessibilidade da seção (axe)', async () => {
    api.on('GET', REQ, 'getVersionRuntimeRequirements', { status: 200, body: view({ declared: declared(2, [{ dependency: 'idna==3.7', origin: 'MANUAL' }]) }) });
    const s = await open();
    const r = await axe.run(s, { rules: { region: { enabled: false } } });
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });
});
