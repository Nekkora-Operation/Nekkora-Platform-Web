import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { csrfStore } from '../../api/csrf';
import { createOperationRegistry, setOperationRegistryForTest } from '../../api/pendingOps';
import { sessionMemory } from '../../app/notices';
import { fakeLocks } from '../../test/fakeLocks';
import { location } from '../../test/helpers';
import { renderApp } from '../../test/render';
import { RouteApi } from '../../test/routeApi';

/**
 * AMBIENTE-UI-001 — página do ambiente de trabalho simplificada:
 * - ordem: cabeçalho (Detalhes, Criar automação, Atualizar), aviso de ativação, "Automações" com "Ver execuções deste
 *   ambiente" e a lista;
 * - as autorizações de execução local saem desta página, e com elas as leituras que só esse bloco fazia
 *   (autorizações, máquinas e Agents);
 * - os dados do ambiente ficam no diálogo "Detalhes do ambiente" (só consulta);
 * - o atalho para Licenças e automações só aparece para quem pode abrir essa área.
 * Respostas por rota conferidas contra o contrato.
 */
const ORG = '0a6e1f9c-3b2d-4c5e-8f71-2a9b3c4d5e6f';
const ANA = '00000000-0000-4000-8000-000000000001';
const WS = '22222222-3333-4444-8555-666666666666';
const T = '2026-11-10T12:00:00Z';
const T2 = '2026-11-20T15:30:00Z';

let api: RouteApi;
let automations: unknown[];

const automation = (id: string, name: string) => ({
  automationId: id,
  workspaceId: WS,
  name,
  description: null,
  status: 'active',
  latestPublishedVersion: { automationVersionId: '99999999-9999-4999-8999-999999999999', versionNumber: 2, publishedAt: T },
  createdAt: T,
  updatedAt: T2,
});

function permissions(org: string[], workspace: string[]) {
  api.on('GET', `/api/v1/o/${ORG}/me/permissions`, 'getMyPermissions', {
    status: 200,
    body: {
      organizationId: ORG,
      membershipId: ANA,
      organization: { roles: org.includes('org.manage') ? ['ORG_ADMIN'] : [], permissions: org },
      allWorkspaces: { permissions: workspace },
      hasWorkspaceAssignments: false,
    },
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
  permissions(['org.manage'], ['automation.read', 'automation.manage', 'automation.execute']);
  api.on('GET', `/api/v1/o/${ORG}/workspaces`, 'listWorkspaces', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/me/permissions/workspaces`), 'listMyWorkspacePermissions', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', `/api/v1/o/${ORG}/workspaces/${WS}`, 'getWorkspace', {
    status: 200,
    body: {
      workspaceId: WS,
      name: 'Financeiro',
      description: 'Contas a pagar e a receber',
      status: 'active',
      client: { clientId: '44444444-4444-4444-8444-444444444444', name: 'Cliente Norte' },
      createdAt: T,
      updatedAt: T2,
    },
  });
  automations = [automation('11111111-1111-4111-8111-111111111111', 'Conciliação bancária'), automation('11111111-1111-4111-8111-111111111112', 'Fechamento mensal')];
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/workspaces/${WS}/automations`), 'listAutomations', () => ({ status: 200, body: { items: automations, nextCursor: null } }));
});
afterEach(() => vi.unstubAllGlobals());

async function open() {
  renderApp(`/o/${ORG}/workspaces/${WS}`);
  await screen.findByRole('heading', { name: 'Financeiro', level: 1 });
  await screen.findByRole('list', { name: 'Automações do ambiente de trabalho' });
}

/** true se `a` vem antes de `b` no documento. */
const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe('AMBIENTE-UI-001: disposição da página do ambiente de trabalho', () => {
  it('ordem aprovada: voltar, cabeçalho com Detalhes/Criar automação/Atualizar, aviso de ativação, Automações com as execuções, lista', async () => {
    await open();
    // "Criar automação" só aparece depois das permissões efetivas (me/permissions e, em seguida, as por ambiente), que podem
    // chegar depois da lista: espera o botão, sem tempo fixo nem prazo maior.
    await screen.findByRole('button', { name: 'Criar automação' });
    const back = screen.getByRole('link', { name: 'Voltar para ambientes de trabalho' });
    const notice = screen.getByText('Ative suas automações para liberar a execução e o monitoramento.');
    const title = screen.getByRole('heading', { name: 'Financeiro', level: 1 });
    const details = screen.getByRole('button', { name: 'Detalhes' });
    const create = screen.getByRole('button', { name: 'Criar automação' });
    const refresh = screen.getByRole('button', { name: 'Atualizar' });
    const section = screen.getByRole('heading', { name: 'Automações', level: 2 });
    const executions = screen.getByRole('link', { name: 'Ver execuções deste ambiente' });
    const list = screen.getByRole('list', { name: 'Automações do ambiente de trabalho' });
    const order = [back, title, details, create, refresh, notice, section, executions, list];
    order.slice(1).forEach((el, i) => expect(before(order[i], el)).toBe(true));
    // o aviso, sem o título de seção antigo nem menção a "esta versão"
    expect(screen.getByText(/Quem administra a organização pode escolher as automações e as máquinas autorizadas em Administração › Licenças e automações\./)).toBeInTheDocument();
    expect(screen.queryByText(/esta versão/)).toBeNull();
    // título e botão das execuções na mesma linha (o mesmo contêiner, que quebra em tela estreita)
    expect(section.parentElement).toBe(executions.parentElement);
    expect(section.parentElement).toHaveClass('pw-prod__section-head');
    // os dados administrativos não ficam mais à vista
    expect(screen.queryByText('Cliente Norte')).toBeNull();
    expect(screen.queryByText('Contas a pagar e a receber')).toBeNull();
  });

  it('as autorizações de execução local saem da página, com as leituras exclusivas desse bloco', async () => {
    await open();
    await screen.findByText('Conciliação bancária');
    expect(screen.queryByRole('heading', { name: /Autorizações de execução local/ })).toBeNull();
    expect(screen.queryByText('Nenhuma autorização de execução local neste ambiente de trabalho.')).toBeNull();
    expect(screen.queryByText('Carregando autorizações…')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Autorizações de execução local' })).toBeNull();
    expect(api.sent('GET', /\/local-run-authorizations/)).toHaveLength(0);
    expect(api.sent('GET', /\/workers$/)).toHaveLength(0);
    expect(api.sent('GET', /\/agents$/)).toHaveLength(0);
  });

  it('"Ver execuções deste ambiente" leva ao histórico filtrado por este ambiente', async () => {
    await open();
    const link = screen.getByRole('link', { name: 'Ver execuções deste ambiente' });
    expect(link).toHaveAttribute('href', `/o/${ORG}/execucoes?aba=historico&workspace=${WS}`);
    fireEvent.click(link);
    // a navegação acontece na própria aplicação (o filtro vai na busca do endereço, conferida no href)
    await waitFor(() => expect(location()).toBe(`/o/${ORG}/execucoes`));
  });
});

describe('AMBIENTE-UI-001: diálogo "Detalhes do ambiente"', () => {
  it('mostra estado, cliente, descrição e datas; só consulta; Esc fecha e o foco volta a "Detalhes"', async () => {
    await open();
    const details = screen.getByRole('button', { name: 'Detalhes' });
    details.focus();
    fireEvent.click(details);
    const dialog = await screen.findByRole('dialog', { name: 'Detalhes do ambiente' });
    for (const term of ['Estado', 'Cliente', 'Descrição', 'Criado em', 'Atualizado em']) expect(within(dialog).getByText(term)).toBeInTheDocument();
    expect(within(dialog).getByText('Ativo')).toBeInTheDocument();
    expect(within(dialog).getByText('Cliente Norte')).toBeInTheDocument();
    expect(within(dialog).getByText('Contas a pagar e a receber')).toBeInTheDocument();
    // as duas datas aparecem (criação e última atualização), cada uma no seu termo
    const dates = [...dialog.querySelectorAll('dd')].slice(3).map((dd) => dd.textContent ?? '');
    expect(dates).toHaveLength(2);
    dates.forEach((d) => expect(d).toMatch(/2026/));
    // só consulta: nenhum campo nem ação além de fechar
    expect(within(dialog).queryAllByRole('textbox')).toHaveLength(0);
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent?.trim() || b.getAttribute('aria-label'))).toEqual(['Fechar']);
    // foco contido: está dentro do diálogo
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Detalhes do ambiente' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Detalhes' })));
  });

  it('o botão "Fechar" fecha; campos vazios mantêm o tratamento existente ("Sem cliente")', async () => {
    api.on('GET', `/api/v1/o/${ORG}/workspaces/${WS}`, 'getWorkspace', {
      status: 200,
      body: { workspaceId: WS, name: 'Financeiro', description: null, status: 'active', client: null, createdAt: T, updatedAt: T },
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Detalhes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Detalhes do ambiente' });
    expect(within(dialog).getByText('Sem cliente')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Detalhes do ambiente' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Detalhes' })));
  });
});

describe('AMBIENTE-UI-001: atalho para Licenças e automações conforme a permissão', () => {
  it('quem administra a organização vê "Abrir Licenças e automações"', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'Abrir Licenças e automações' })).toHaveAttribute('href', `/o/${ORG}/administracao/licencas`);
  });

  it('sem org.manage: o aviso fica, sem o link inacessível', async () => {
    permissions([], ['automation.read', 'automation.execute']);
    await open();
    expect(screen.getByText('Ative suas automações para liberar a execução e o monitoramento.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Abrir Licenças e automações' })).toBeNull();
    // sem automation.manage, não há "Criar automação"; "Detalhes" e "Atualizar" continuam
    expect(screen.queryByRole('button', { name: 'Criar automação' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Detalhes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Atualizar' })).toBeInTheDocument();
  });
});

describe('AMBIENTE-UI-001: ações e lista', () => {
  it('"Criar automação" abre a página de criação', async () => {
    await open();
    // "Criar automação" só aparece depois das permissões efetivas (me/permissions e, em seguida, as por ambiente), que podem
    // chegar depois da lista: espera o botão, sem tempo fixo nem prazo maior.
    await screen.findByRole('button', { name: 'Criar automação' });
    fireEvent.click(screen.getByRole('button', { name: 'Criar automação' }));
    await waitFor(() => expect(location()).toBe(`/o/${ORG}/workspaces/${WS}/nova-automacao`));
  });

  it('"Atualizar" relê o ambiente e as automações', async () => {
    await open();
    const ws = api.sent('GET', `/api/v1/o/${ORG}/workspaces/${WS}`).length;
    const list = api.sent('GET', new RegExp(`/workspaces/${WS}/automations`)).length;
    automations = [...automations, automation('11111111-1111-4111-8111-111111111113', 'Relatório diário')];
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
    expect(await screen.findByRole('link', { name: 'Relatório diário' })).toBeInTheDocument();
    expect(api.sent('GET', `/api/v1/o/${ORG}/workspaces/${WS}`).length).toBeGreaterThan(ws);
    expect(api.sent('GET', new RegExp(`/workspaces/${WS}/automations`)).length).toBeGreaterThan(list);
  });

  it('com automações: a lista mostra cada uma com link', async () => {
    await open();
    expect(screen.getByRole('link', { name: 'Conciliação bancária' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Fechamento mensal' })).toBeInTheDocument();
  });

  it('sem automações: estado vazio, com o título e as execuções no lugar', async () => {
    automations = [];
    renderApp(`/o/${ORG}/workspaces/${WS}`);
    expect(await screen.findByText('Nenhuma automação neste ambiente de trabalho.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Automações', level: 2 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver execuções deste ambiente' })).toBeInTheDocument();
  });
});

describe('AMBIENTE-UI-002: automações em cards', () => {
  it('um card por automação, na ordem da API: nome como link, situação, versão publicada e última atualização', async () => {
    automations = [
      automation('11111111-1111-4111-8111-111111111111', 'Conciliação bancária'),
      { ...automation('11111111-1111-4111-8111-111111111112', 'Fechamento mensal'), status: 'suspended', latestPublishedVersion: null },
      { ...automation('11111111-1111-4111-8111-111111111113', 'Transferência antiga'), status: 'archived' },
    ];
    await open();
    const list = screen.getByRole('list', { name: 'Automações do ambiente de trabalho' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => within(li).getByRole('heading', { level: 3 }).textContent)).toEqual(['Conciliação bancária', 'Fechamento mensal', 'Transferência antiga']);
    expect(screen.queryByRole('table')).toBeNull();

    const [first, second, third] = items;
    expect(within(first).getByRole('link', { name: 'Conciliação bancária' })).toHaveAttribute('href', `/o/${ORG}/automacoes/11111111-1111-4111-8111-111111111111`);
    expect(within(first).getByText('Ativo')).toBeInTheDocument();
    expect(within(first).getByText(/^Versão 2 publicada em/)).toBeInTheDocument();
    expect(within(first).getByText(/^Atualizada em/)).toBeInTheDocument();
    // a situação é a do cadastro, anunciada como tal (nada de licença nem de "pronta para executar")
    expect(within(first).getByText('Situação da automação:')).toHaveClass('nk-visually-hidden');
    expect(within(first).queryByText(/licen|pronta|executar/i)).toBeNull();

    expect(within(second).getByText('Suspenso')).toBeInTheDocument();
    expect(within(second).getByText('Nenhuma versão publicada')).toBeInTheDocument();
    expect(within(third).getByText('Arquivado')).toBeInTheDocument();
  });

  it('nenhuma leitura por card: só a lista do ambiente', async () => {
    await open();
    expect(api.sent('GET', /\/automations\/[^/]+$/)).toHaveLength(0);
    expect(api.sent('GET', /\/versions/)).toHaveLength(0);
  });
});
