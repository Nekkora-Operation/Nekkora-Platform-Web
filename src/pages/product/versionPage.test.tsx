import axe from 'axe-core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { csrfStore } from '../../api/csrf';
import { createOperationRegistry, setOperationRegistryForTest } from '../../api/pendingOps';
import { sessionMemory } from '../../app/notices';
import { fakeLocks } from '../../test/fakeLocks';
import { renderApp } from '../../test/render';
import { RouteApi } from '../../test/routeApi';

/**
 * VERSAO-UI-001 — página da versão organizada: cabeçalho com "Detalhes"; Python e dependências (ambiente de execução e
 * dependências); Configurações avançadas (argumentos); e os controles de pacote, publicação e execução. O SHA-256 dos
 * bytes do ZIP e a impressão do pacote saem da apresentação (não do contrato). Ambiente e argumentos são o mesmo PATCH do
 * rascunho, mas cada botão envia SÓ o seu campo. Respostas por rota conferidas contra o contrato.
 */
const ORG = '0a6e1f9c-3b2d-4c5e-8f71-2a9b3c4d5e6f';
const VERSION = '22222222-3333-4444-8555-666666666666';
const AUT = '7f8091a2-3b4c-4d5e-8f60-718293a4b5c6';
const WS = '5d6e7f80-1a2b-4c3d-8e4f-9a0b1c2d3e4f';
const W1 = '11111111-2222-4333-8444-555555555555';
const AUTH = '99999999-8888-4777-8666-555555555555';
const SHA = 'a'.repeat(64);
const FP = 'b'.repeat(64);
const T = '2026-11-10T10:00:00Z';
const PATH = `/api/v1/o/${ORG}/automation-versions/${VERSION}`;

let api: RouteApi;
let current: ReturnType<typeof version>;

function version(opts: { status?: 'DRAFT' | 'PUBLISHED'; args?: string[]; runtime?: string; noPackage?: boolean; sparse?: boolean } = {}) {
  return {
    automationVersionId: VERSION,
    automationId: AUT,
    workspaceId: WS,
    versionNumber: 3,
    status: opts.status ?? 'DRAFT',
    runtime: opts.runtime ?? 'python3.12',
    entrypoint: opts.sparse ? null : 'main.py',
    arguments: opts.args ?? [],
    artifactReference: null,
    artifact: opts.noPackage
      ? null
      : {
          artifactId: VERSION,
          sha256: SHA,
          sizeBytes: 3_500_000,
          fingerprintRule: 'nekkora-agent/external-python-fingerprint/1' as const,
          fingerprint: FP,
          filesCount: 12,
          manifestVersion: '1.0.0',
          framework: null,
          executionMode: null,
          declaredGenerator: opts.sparse ? null : 'nekkora-codegen 2.1',
          provenance: 'DECLARED' as const,
          receivedAt: T,
          packageKind: 'EXTERNAL_PYTHON' as const,
          packageName: opts.sparse ? null : 'conciliacao',
          packageVersion: opts.sparse ? null : '1.4.0',
          pythonRequirement: opts.sparse ? null : '>=3.11',
          dependencies: ['requests==2.32.3'],
        },
    agentPackage: { fingerprintRule: 'nekkora-agent/external-python-fingerprint/1', fingerprint: FP },
    createdAt: T,
    publishedAt: opts.status === 'PUBLISHED' ? T : null,
    publishedByMembershipId: opts.status === 'PUBLISHED' ? VERSION : null,
  };
}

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
  permissions(['automation.read', 'automation.manage', 'automation.publish', 'automation.execute']);
  api.on('GET', `/api/v1/o/${ORG}/workspaces`, 'listWorkspaces', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/me/permissions/workspaces`), 'listMyWorkspacePermissions', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', `/api/v1/o/${ORG}/automations/${AUT}`, 'getAutomation', {
    status: 200,
    body: { automationId: AUT, workspaceId: WS, name: 'Conciliação bancária', description: null, status: 'active', latestPublishedVersion: null, createdAt: T, updatedAt: T },
  });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/workspaces/${WS}/local-run-authorizations`), 'listLocalRunAuthorizations', { status: 200, body: { items: [], nextCursor: null } });
  current = version();
  api.on('GET', PATH, 'getAutomationVersion', () => ({ status: 200, body: current }));
  // a API real mantém o campo que não veio no PATCH (o mesmo que esta rota faz)
  api.on('PATCH', PATH, 'updateAutomationVersionDraft', (req) => {
    const body = req.body as { runtime?: string; arguments?: string[] };
    current = { ...current, ...(body.runtime !== undefined ? { runtime: body.runtime } : {}), ...(body.arguments !== undefined ? { arguments: body.arguments } : {}) };
    return { status: 200, body: current };
  });
});

/** Abre a página; `edit`: espera as permissões chegarem e os campos do rascunho aparecerem. */
const open = async (edit = false) => {
  renderApp(`/o/${ORG}/versoes/${VERSION}`);
  await screen.findByRole('heading', { name: 'Python e dependências', level: 2 });
  await screen.findByRole('heading', { name: /^Conciliação bancária — versão 3/, level: 1 });
  if (edit) await screen.findByRole('button', { name: 'Salvar ambiente de execução' });
};
const patches = () => api.sent('PATCH', PATH);
const advanced = () => screen.getByRole('heading', { name: 'Configurações avançadas', level: 2 }).closest('details') as HTMLDetailsElement;
const toggleAdvanced = () => fireEvent.click(advanced().querySelector('summary')!);
const argsField = () => screen.getByLabelText(/^Argumentos de execução — opcional/) as HTMLTextAreaElement;
const runtimeField = () => screen.getByRole('textbox', { name: /^Ambiente de execução/ }) as HTMLInputElement;

describe('VERSAO-UI-001: estrutura da página da versão', () => {
  it('ordem: cabeçalho com Detalhes, Python e dependências, Configurações avançadas e os controles de pacote e publicação', async () => {
    await open(true);
    expect(screen.getByRole('link', { name: /Voltar para Conciliação bancária/ })).toBeInTheDocument();
    const order = ['Detalhes', 'Python e dependências', 'Configurações avançadas', 'Pacote', 'Publicação'].map((n) =>
      n === 'Detalhes' ? screen.getByRole('button', { name: 'Detalhes' }) : screen.getByRole('heading', { name: n, level: 2 }),
    );
    for (let i = 1; i < order.length; i++) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // o ambiente de execução é parte de "Python e dependências", com a explicação de que não escolhe o Python da máquina
    const python = screen.getByRole('heading', { name: 'Python e dependências', level: 2 }).closest('section')!;
    expect(within(python).getByRole('textbox', { name: /^Ambiente de execução/ })).toHaveValue('python3.12');
    expect(python).toHaveTextContent('Ele não escolhe o Python da máquina');
    // o campo não é a escolha do modo ("Python preparado" ou "Ambiente por execução"): os modos só aparecem no texto das dependências
    const runtimeGroup = screen.getByRole('group', { name: 'Ambiente de execução' });
    expect(runtimeGroup).not.toHaveTextContent(/Python preparado|Ambiente por execução/);
    // nada de "Comando do rascunho" nem do cartão descritivo na página
    expect(screen.queryByRole('heading', { name: 'Comando do rascunho' })).toBeNull();
    expect(screen.queryByText('Estado')).toBeNull();
  });

  it('identificadores técnicos fora da página e do diálogo, mesmo com o pacote na resposta; publicar continua com o par conferido', async () => {
    await open();
    const body = () => document.body.textContent ?? '';
    expect(body()).not.toContain(SHA);
    expect(body()).not.toContain(FP);
    expect(body()).not.toMatch(/SHA-256 dos bytes|Impressão do pacote|external-python-fingerprint/);
    fireEvent.click(screen.getByRole('button', { name: 'Detalhes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Detalhes da versão' });
    expect(dialog.textContent).not.toContain(SHA);
    expect(dialog.textContent).not.toContain(FP);
    expect(dialog).not.toHaveTextContent(/SHA-256|Impressão|fingerprint/);
    expect(within(dialog).queryByRole('button', { name: /Copiar/ })).toBeNull();
  });

  it('autorizações da versão publicada sem a coluna "Impressão do pacote"; o vínculo continua na resposta', async () => {
    current = version({ status: 'PUBLISHED' });
    api.on('GET', new RegExp(`/api/v1/o/${ORG}/workspaces/${WS}/local-run-authorizations`), 'listLocalRunAuthorizations', {
      status: 200,
      body: {
        items: [
          {
            authorizationId: AUTH,
            workspaceId: WS,
            workerId: W1,
            automationId: AUT,
            automationVersionId: VERSION,
            packageFingerprint: FP,
            grantedAt: T,
            validUntil: new Date(Date.now() + 86_400_000).toISOString(),
            revokedAt: null,
            sourceKind: 'EXTERNAL_PACKAGE',
            packageFingerprintRule: 'nekkora-agent/external-python-fingerprint/1',
          },
        ],
      },
    });
    await open();
    const table = await screen.findByRole('table', { name: 'Autorizações de execução local.' });
    expect(within(table).queryByRole('columnheader', { name: 'Impressão do pacote' })).toBeNull();
    expect(table.textContent).not.toContain(FP.slice(0, 8));
    expect(within(table).getByRole('columnheader', { name: 'Vale até' })).toBeInTheDocument();
  });
});

describe('VERSAO-UI-001: diálogo "Detalhes da versão"', () => {
  it('dados completos: estado, datas, entrada, pacote e gerador declarado não verificado; sem repetir as dependências; Esc devolve o foco', async () => {
    await open();
    const button = screen.getByRole('button', { name: 'Detalhes' });
    button.focus();
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Detalhes da versão' });
    for (const [term, value] of [
      ['Estado', 'Rascunho'],
      ['Publicada em', 'Não publicada'],
      ['Arquivo de entrada', 'main.py'],
      ['Tipo do pacote', 'Python externo (sem framework Nekkora)'],
      ['Tamanho', '3.3 MiB'],
      ['Quantidade de arquivos', '12'],
      ['Projeto e versão (declarados)', 'conciliacao 1.4.0'],
      ['Versão do manifesto', '1.0.0'],
      ['Python exigido pelo pacote', '>=3.11'],
      ['Gerador (declarado)', 'nekkora-codegen 2.1 — declarado no manifesto, não verificado'],
    ])
      expect(dialog).toHaveTextContent(`${term}${value}`);
    expect(within(dialog).getByText('Criada em')).toBeInTheDocument();
    expect(within(dialog).getByText('Recebido em')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('não são uma assinatura nem uma certificação');
    expect(dialog).not.toHaveTextContent('requests==2.32.3');
    fireEvent.keyDown(document.activeElement ?? dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Detalhes da versão' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it('campos ausentes e versão sem pacote: "Não informado", "Não declarado" e o aviso do pacote', async () => {
    current = version({ sparse: true });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Detalhes' }));
    let dialog = await screen.findByRole('dialog', { name: 'Detalhes da versão' });
    expect(dialog).toHaveTextContent('Arquivo de entradaNão informado');
    expect(dialog).toHaveTextContent('Projeto e versão (declarados)Não declarados');
    expect(dialog).toHaveTextContent('Python exigido pelo pacoteNão declarado');
    expect(dialog).toHaveTextContent('Gerador (declarado)Não declarado');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    current = version({ noPackage: true });
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
    await screen.findByText('Esta versão ainda não tem pacote.', {}, { timeout: 3000 }).catch(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Detalhes' }));
    dialog = await screen.findByRole('dialog', { name: 'Detalhes da versão' });
    await waitFor(() => expect(within(dialog).getByText('Esta versão ainda não tem pacote.')).toBeInTheDocument());
  });
});

describe('VERSAO-UI-001: argumentos em Configurações avançadas', () => {
  it('sem argumentos: recolhida, com "Nenhum argumento configurado"', async () => {
    await open();
    expect(advanced().open).toBe(false);
    expect(advanced().querySelector('summary')).toHaveTextContent('Nenhum argumento configurado');
  });

  it('com argumentos salvos: recolhida mostra "2 argumentos configurados"; aberta, os mesmos na mesma ordem', async () => {
    current = version({ args: ['--mes', '2026-11'] });
    await open();
    expect(advanced().open).toBe(false);
    expect(advanced().querySelector('summary')).toHaveTextContent('2 argumentos configurados');
    toggleAdvanced();
    await waitFor(() => expect(advanced().open).toBe(true));
    expect(argsField()).toHaveValue('--mes\n2026-11');
    expect(argsField()).toHaveAccessibleDescription(/Informe um argumento por linha, somente se sua automação precisar/);
  });

  it('salvar o ambiente envia só o ambiente: os argumentos salvos e os editados na tela continuam', async () => {
    current = version({ args: ['--mes', '2026-11'] });
    await open(true);
    toggleAdvanced();
    fireEvent.change(argsField(), { target: { value: '--mes\n2026-12' } }); // edição ainda não salva
    toggleAdvanced(); // recolher não limpa
    fireEvent.change(runtimeField(), { target: { value: 'python3.11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ambiente de execução' }));
    expect(await screen.findByText('Ambiente de execução salvo. Os argumentos não mudaram.')).toBeInTheDocument();
    expect(patches()).toHaveLength(1);
    expect(patches()[0].body).toEqual({ runtime: 'python3.11' });
    expect(current.arguments).toEqual(['--mes', '2026-11']);
    expect(argsField()).toHaveValue('--mes\n2026-12');
    expect(advanced().querySelector('summary')).toHaveTextContent('Alterações não salvas');
    await waitFor(() => expect(runtimeField()).toHaveValue('python3.11'));
  });

  it('salvar os argumentos envia só os argumentos, na ordem: não restaura um ambiente antigo', async () => {
    await open(true);
    // outra aba mudou o ambiente depois desta leitura: salvar os argumentos não o devolve ao valor da tela
    current = { ...current, runtime: 'python3.13' };
    toggleAdvanced();
    fireEvent.change(argsField(), { target: { value: '  --b \n\n--a\n' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar argumentos' }));
    expect(await screen.findByText('Argumentos salvos. O ambiente de execução não mudou.')).toBeInTheDocument();
    expect(patches()).toHaveLength(1);
    expect(patches()[0].body).toEqual({ arguments: ['--b', '--a'] });
    expect(current.runtime).toBe('python3.13');
    await waitFor(() => expect(advanced().querySelector('summary')).toHaveTextContent('2 argumentos configurados'));
  });

  it('ambiente em branco: salva o padrão python3.12; formato inválido: recusa na tela, sem envio', async () => {
    current = version({ runtime: 'python3.11' });
    await open(true);
    fireEvent.change(runtimeField(), { target: { value: 'python2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ambiente de execução' }));
    expect(await screen.findByText('Use o formato python3.N (por exemplo, python3.12).')).toBeInTheDocument();
    expect(runtimeField()).toHaveAttribute('aria-invalid', 'true');
    expect(patches()).toEqual([]);
    fireEvent.change(runtimeField(), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ambiente de execução' }));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0].body).toEqual({ runtime: 'python3.12' });
  });

  it('erro de validação dos argumentos: a seção abre, o erro fica ligado ao campo e recebe o foco; nada é enviado', async () => {
    await open(true);
    expect(advanced().open).toBe(false);
    toggleAdvanced();
    fireEvent.change(argsField(), { target: { value: Array.from({ length: 21 }, (_, i) => `--a${i}`).join('\n') } });
    toggleAdvanced(); // recolhida, o botão não é alcançável; o erro chega pelo envio do formulário aberto de novo
    toggleAdvanced();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar argumentos' }));
    expect(await screen.findByText('Até 20 argumentos, cada um com até 200 caracteres.')).toBeInTheDocument();
    expect(advanced().open).toBe(true);
    expect(argsField()).toHaveAttribute('aria-invalid', 'true');
    expect(argsField()).toHaveAccessibleDescription(/Até 20 argumentos/);
    await waitFor(() => expect(document.activeElement).toBe(argsField()));
    expect(patches()).toEqual([]);
  });

  it('resultado incerto: avisa sem reenviar e mantém o que foi digitado', async () => {
    api.on('PATCH', PATH, 'updateAutomationVersionDraft', { status: 500, body: { error: 'internal_error' } });
    await open(true);
    toggleAdvanced();
    fireEvent.change(argsField(), { target: { value: '--x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar argumentos' }));
    expect(await screen.findByText('Não foi possível confirmar se os argumentos foram salvos. Atualize a página e confira antes de salvar de novo.')).toBeInTheDocument();
    expect(patches()).toHaveLength(1);
    expect(argsField()).toHaveValue('--x');
  });

  it('quem só consulta (rascunho) e versão publicada: sem campos nem botões de salvar; ambiente e argumentos à vista', async () => {
    permissions(['automation.read']);
    current = version({ args: ['--mes', '2026-11'] });
    await open();
    await screen.findByText(/Só quem gerencia esta automação pode alterar as dependências|Envie o pacote/).catch(() => undefined);
    expect(screen.queryByRole('textbox', { name: /^Ambiente de execução/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Salvar ambiente|Salvar argumentos/ })).toBeNull();
    const python = screen.getByRole('heading', { name: 'Python e dependências', level: 2 }).closest('section')!;
    expect(within(python).getByText('python3.12')).toBeInTheDocument();
    expect(advanced().querySelector('summary')).toHaveTextContent('2 argumentos configurados');
    toggleAdvanced();
    const list = within(advanced()).getByRole('list', { name: 'Argumentos de execução desta versão' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['--mes', '2026-11']);
    expect(screen.queryByRole('heading', { name: 'Publicação' })).toBeNull();
  });

  it('versão publicada com gerenciar: só consulta do comando; o pacote oferece o download', async () => {
    current = version({ status: 'PUBLISHED', args: ['--x'] });
    await open();
    expect(await screen.findByRole('button', { name: 'Baixar pacote' })).toBeEnabled();
    expect(screen.queryByRole('textbox', { name: /^Ambiente de execução/ })).toBeNull();
    expect(advanced().querySelector('summary')).toHaveTextContent('1 argumento configurado');
  });
});

describe('VERSAO-UI-001: acessibilidade', () => {
  it('página (rascunho, avançadas aberta) e diálogo sem violações de axe', async () => {
    current = version({ args: ['--x'] });
    await open();
    toggleAdvanced();
    let result = await axe.run(document.body, { rules: { region: { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Detalhes' }));
    await screen.findByRole('dialog', { name: 'Detalhes da versão' });
    result = await axe.run(document.body, { rules: { region: { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});
