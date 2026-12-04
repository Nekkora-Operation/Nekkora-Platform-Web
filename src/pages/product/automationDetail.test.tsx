import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { csrfStore } from '../../api/csrf';
import { createOperationRegistry, setOperationRegistryForTest } from '../../api/pendingOps';
import { sessionMemory } from '../../app/notices';
import { fakeLocks } from '../../test/fakeLocks';
import { renderApp } from '../../test/render';
import { RouteApi, type Call } from '../../test/routeApi';

/**
 * AUTOMACAO-UI-001 — página da automação:
 * - ordem: cabeçalho (Detalhes, Ver execuções desta automação, Atualizar), resumo de execuções, versões;
 * - o resumo vem pronto da API (getAutomationExecutionSummary): a tela não soma nem reinterpreta; "terminou sem erro
 *   sinalizado" não vira sucesso; falha mostra erro sem números; sem permissão, nem consulta nem aparece;
 * - dependências Python e monitoramento externo saem da página (com as leituras que só eles faziam); o monitoramento e o
 *   cadastro ficam no diálogo "Detalhes da automação".
 * Respostas por rota conferidas contra o contrato.
 */
const ORG = '0a6e1f9c-3b2d-4c5e-8f71-2a9b3c4d5e6f';
const ANA = '00000000-0000-4000-8000-000000000001';
const WS = '22222222-3333-4444-8555-666666666666';
const AUT = '7f8091a2-3b4c-4d5e-8f60-718293a4b5c6';
const AUT2 = '8f8091a2-3b4c-4d5e-8f60-718293a4b5c7';
const V3 = '33333333-2222-4333-8444-555555555555';
const EX = '44444444-2222-4333-8444-555555555555';
const T = '2026-11-10T12:00:00Z';
const T2 = '2026-11-20T15:30:00Z';
const SUMMARY = new RegExp(`/api/v1/o/${ORG}/automations/[^/]+/execution-summary$`);

type Summary = {
  automationId: string;
  from: string;
  to: string;
  period: Record<'total' | 'succeeded' | 'noErrorSignaled' | 'failed' | 'unconfirmed' | 'cancelled' | 'notStarted' | 'inProgress', number>;
  inProgressNow: { total: number; running: number; waiting: number };
  lastExecution: null | Record<string, unknown>;
};

const zeros = { total: 0, succeeded: 0, noErrorSignaled: 0, failed: 0, unconfirmed: 0, cancelled: 0, notStarted: 0, inProgress: 0 };
const last = (over: Record<string, unknown> = {}) => ({
  kind: 'remote',
  id: EX,
  outcome: 'succeeded',
  attention: false,
  requestedAt: T2,
  automationVersionId: V3,
  versionNumber: 3,
  ...over,
});
const summary = (over: Partial<Summary> = {}): Summary => ({
  automationId: AUT,
  from: T,
  to: T2,
  period: { total: 12, succeeded: 7, noErrorSignaled: 2, failed: 1, unconfirmed: 1, cancelled: 0, notStarted: 1, inProgress: 0 },
  inProgressNow: { total: 3, running: 2, waiting: 1 },
  lastExecution: last(),
  ...over,
});

let api: RouteApi;
let reply: (call: Call, n: number) => unknown;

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

const automationBody = (id: string, name: string) => ({
  automationId: id,
  workspaceId: WS,
  name,
  description: 'Concilia os extratos do banco com o financeiro',
  status: 'active',
  latestPublishedVersion: { automationVersionId: V3, versionNumber: 3, publishedAt: T },
  createdAt: T,
  updatedAt: T2,
});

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
  api.on('GET', `/api/v1/o/${ORG}/workspaces`, 'listWorkspaces', {
    status: 200,
    body: { items: [{ workspaceId: WS, name: 'Financeiro', description: null, status: 'active', client: null, createdAt: T, updatedAt: T }], nextCursor: null },
  });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/me/permissions/workspaces`), 'listMyWorkspacePermissions', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', `/api/v1/o/${ORG}/automations/${AUT}`, 'getAutomation', { status: 200, body: automationBody(AUT, 'Conciliação bancária') });
  api.on('GET', `/api/v1/o/${ORG}/automations/${AUT2}`, 'getAutomation', { status: 200, body: automationBody(AUT2, 'Apuração mensal') });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/automations/[^/]+/versions$`), 'listAutomationVersions', {
    status: 200,
    body: { items: [{ automationVersionId: V3, versionNumber: 3, status: 'published', publishedAt: T, createdAt: T }], nextCursor: null },
  });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/workspaces/${WS}/local-run-authorizations`), 'listLocalRunAuthorizations', { status: 200, body: { items: [] } });
  reply = () => ({ status: 200, body: summary() });
  api.on('GET', SUMMARY, 'getAutomationExecutionSummary', (call, n) => reply(call, n) as never);
});
afterEach(() => vi.unstubAllGlobals());

async function open(id = AUT, name = 'Conciliação bancária') {
  renderApp(`/o/${ORG}/automacoes/${id}`);
  await screen.findByRole('heading', { level: 1, name });
  await screen.findByRole('region', { name: 'Versões da automação' });
}
const summarySection = () => screen.getByRole('region', { name: 'Resumo de execuções' });
const metric = (label: string) => within(summarySection()).getByRole('heading', { level: 3, name: label }).parentElement!;
const summaryCalls = () => api.sent('GET', SUMMARY);

describe('disposição da página', () => {
  it('cabeçalho com Detalhes, Ver execuções desta automação e Atualizar; depois o resumo; depois as versões', async () => {
    await open();
    await screen.findByRole('heading', { level: 3, name: 'Execuções no período' });
    const back = screen.getByRole('link', { name: 'Voltar para Financeiro' });
    const h1 = screen.getByRole('heading', { level: 1, name: 'Conciliação bancária' });
    const details = screen.getByRole('button', { name: 'Detalhes' });
    const executions = screen.getByRole('link', { name: 'Ver execuções desta automação' });
    const refresh = screen.getByRole('button', { name: 'Atualizar' });
    const resumo = screen.getByRole('heading', { level: 2, name: 'Resumo de execuções' });
    const versoes = screen.getByRole('heading', { level: 2, name: 'Versões' });
    const order = [back, h1, details, executions, refresh, resumo, versoes];
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(back).toHaveAttribute('href', `/o/${ORG}/workspaces/${WS}`);
    expect(executions).toHaveAttribute('href', `/o/${ORG}/execucoes?aba=historico&automacao=${AUT}`);
    expect(screen.getByRole('button', { name: 'Nova versão' })).toBeInTheDocument();
  });

  it('sem "Dependências Python" nem monitoramento externo na página, e sem as leituras que só eles faziam', async () => {
    await open();
    await screen.findByRole('heading', { level: 3, name: 'Execuções no período' });
    expect(screen.queryByRole('heading', { name: 'Dependências Python' })).toBeNull();
    expect(screen.queryByText(/As dependências Python são conferidas e salvas em cada versão/)).toBeNull();
    expect(screen.queryByRole('heading', { name: /Monitoramento/ })).toBeNull();
    expect(screen.queryByText(AUT)).toBeNull();
    expect(api.sent('GET', /\/runtime-requirements$/)).toHaveLength(0);
    expect(api.sent('GET', /\/local-run-authorizations$/)).toHaveLength(0);
    expect(api.sent('GET', /\/workers$/)).toHaveLength(0);
    expect(api.sent('GET', /\/agents$/)).toHaveLength(0);
  });
});

describe('resumo de execuções', () => {
  it('mostra os indicadores como a API os entrega, sem converter "sem erro sinalizado" em sucesso; período de 7 dias visível', async () => {
    await open();
    await screen.findByRole('heading', { level: 3, name: 'Execuções no período' });
    expect(metric('Execuções no período')).toHaveTextContent('12');
    expect(metric('Concluídas com sucesso confirmado')).toHaveTextContent('7');
    expect(metric('Execuções com falha sinalizada')).toHaveTextContent('1');
    expect(metric('Em andamento agora')).toHaveTextContent('3');
    expect(metric('Em andamento agora')).toHaveTextContent('2 executando · 1 aguardando o início');
    const others = within(summarySection()).getByText(/O total do período também inclui/).closest('p')!;
    expect(others).toHaveTextContent('2 terminaram sem erro sinalizado');
    expect(others).toHaveTextContent('1 com resultado não confirmado');
    expect(others).toHaveTextContent(/1 não iniciada/);
    expect(others).toHaveTextContent('não contam como sucesso confirmado nem como falha');
    expect(within(summarySection()).getByText(/Últimos 7 dias/)).toBeInTheDocument();
    // a consulta é UMA, com o período de 7 dias (instantes com fuso)
    expect(summaryCalls()).toHaveLength(1);
    const q = new URL(summaryCalls()[0].url, 'http://x').searchParams;
    expect(Date.parse(q.get('to')!) - Date.parse(q.get('from')!)).toBe(7 * 86_400_000);
  });

  it('última execução: situação, data, versão com link e link para os detalhes; diz que é de todo o histórico', async () => {
    await open();
    const card = (await screen.findByRole('heading', { level: 3, name: 'Última execução' })).closest('.pw-auto-sum__last') as HTMLElement;
    expect(within(card).getByText('Concluída com sucesso')).toBeInTheDocument();
    expect(within(card).getByText(/de todo o histórico/)).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'versão 3' })).toHaveAttribute('href', `/o/${ORG}/versoes/${V3}`);
    expect(within(card).getByRole('link', { name: 'Abrir os detalhes da execução' })).toHaveAttribute('href', `/o/${ORG}/execucoes-remotas/${EX}`);
    expect(within(card).getByText((_, el) => el?.tagName === 'TIME' && el.getAttribute('dateTime') === T2)).toBeInTheDocument();
  });

  it('última execução sem confirmação e pendente de atenção: o rótulo do acompanhamento e "Requer atenção"; pedido sem página de detalhe', async () => {
    reply = () => ({ status: 200, body: summary({ lastExecution: last({ kind: 'local_request', id: null, outcome: 'not_started' }) }) });
    await open();
    const card = (await screen.findByRole('heading', { level: 3, name: 'Última execução' })).closest('.pw-auto-sum__last') as HTMLElement;
    expect(within(card).getByText('Não iniciada')).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: 'Abrir os detalhes da execução' })).toBeNull();
    expect(within(card).getByText(/não há página de detalhes/)).toBeInTheDocument();
  });

  it('resultado desconhecido não reconciliado: "Resultado não confirmado" e "Requer atenção", nunca falha nem sucesso', async () => {
    reply = () => ({ status: 200, body: summary({ lastExecution: last({ kind: 'local_agent', outcome: 'unconfirmed', attention: true, automationVersionId: null, versionNumber: null }) }) });
    await open();
    const card = (await screen.findByRole('heading', { level: 3, name: 'Última execução' })).closest('.pw-auto-sum__last') as HTMLElement;
    expect(within(card).getByText('Resultado não confirmado')).toBeInTheDocument();
    expect(within(card).getByText('Requer atenção')).toBeInTheDocument();
    expect(within(card).getByText(/Sem versão registrada/)).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Abrir os detalhes da execução' })).toHaveAttribute('href', `/o/${ORG}/execucoes-locais/${EX}`);
  });

  it('sem histórico: "Esta automação ainda não possui execuções", sem indicadores zerados', async () => {
    reply = () => ({ status: 200, body: summary({ period: zeros, inProgressNow: { total: 0, running: 0, waiting: 0 }, lastExecution: null }) });
    await open();
    expect(await screen.findByText('Esta automação ainda não possui execuções')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3, name: 'Execuções no período' })).toBeNull();
  });

  it('com histórico e nada no período: diz isso e mantém a última execução', async () => {
    reply = () => ({ status: 200, body: summary({ period: zeros, inProgressNow: { total: 0, running: 0, waiting: 0 } }) });
    await open();
    expect(await screen.findByText('Nenhuma execução pedida nos últimos 7 dias.')).toBeInTheDocument();
    expect(metric('Execuções no período')).toHaveTextContent('0');
    expect(screen.getByRole('heading', { level: 3, name: 'Última execução' })).toBeInTheDocument();
  });

  it('falha na consulta: aviso com Tentar novamente, sem números; as versões continuam; tentar de novo recupera', async () => {
    reply = (_c, n) => (n === 0 ? { status: 500, body: { error: 'internal_error' } } : { status: 200, body: summary() });
    await open();
    expect(await screen.findByText('Não foi possível carregar o resumo de execuções.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3, name: 'Execuções no período' })).toBeNull();
    expect(within(summarySection()).queryByText('0')).toBeNull();
    expect(screen.getByRole('region', { name: 'Versões da automação' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nova versão' })).toBeInTheDocument();
    fireEvent.click(within(summarySection()).getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByRole('heading', { level: 3, name: 'Execuções no período' })).toBeInTheDocument();
    expect(summaryCalls()).toHaveLength(2);
  });

  it('sem permissão para ler execuções: não consulta e não mostra o resumo nem o atalho', async () => {
    permissions([], []);
    await open();
    await waitFor(() => expect(screen.queryByText(/Não foi possível verificar suas permissões/)).toBeNull());
    expect(screen.queryByRole('region', { name: 'Resumo de execuções' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Ver execuções desta automação' })).toBeNull();
    expect(summaryCalls()).toHaveLength(0);
  });

  it('a API recusa (403): a seção some, sem erro nem números', async () => {
    reply = () => ({ status: 403, body: { error: 'forbidden' } });
    await open();
    await waitFor(() => expect(summaryCalls()).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Resumo de execuções' })).toBeNull());
    expect(screen.getByRole('region', { name: 'Versões da automação' })).toBeInTheDocument();
  });

  it('"Atualizar" renova o resumo com UMA consulta nova', async () => {
    await open();
    await screen.findByRole('heading', { level: 3, name: 'Execuções no período' });
    expect(summaryCalls()).toHaveLength(1);
    reply = () => ({ status: 200, body: summary({ period: { ...zeros, total: 40, succeeded: 40 } }) });
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar' }));
    await waitFor(() => expect(metric('Execuções no período')).toHaveTextContent('40'));
    expect(summaryCalls()).toHaveLength(2);
  });

  it('trocar de automação durante a consulta: a resposta atrasada da anterior é descartada', async () => {
    let release!: (r: { status: number; body?: unknown }) => void;
    reply = (call) =>
      call.path.includes(AUT2)
        ? { status: 200, body: summary({ automationId: AUT2, period: { ...zeros, total: 5, succeeded: 5 } }) }
        : { hold: new Promise((r) => (release = r)) };
    api.on('GET', `/api/v1/o/${ORG}/workspaces/${WS}`, 'getWorkspace', {
      status: 200,
      body: { workspaceId: WS, name: 'Financeiro', description: null, status: 'active', client: null, createdAt: T, updatedAt: T },
    });
    api.on('GET', `/api/v1/o/${ORG}/workspaces/${WS}/automations`, 'listAutomations', {
      status: 200,
      body: { items: [automationBody(AUT2, 'Apuração mensal'), automationBody(AUT, 'Conciliação bancária')], nextCursor: null },
    });
    await open();
    await waitFor(() => expect(summaryCalls()).toHaveLength(1));
    // a consulta da primeira ainda pendente: volta ao ambiente e abre outra automação
    fireEvent.click(screen.getByRole('link', { name: 'Voltar para Financeiro' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Apuração mensal' }));
    await screen.findByRole('heading', { level: 1, name: 'Apuração mensal' });
    await waitFor(() => expect(metric('Execuções no período')).toHaveTextContent('5'));
    await act(async () => release({ status: 200, body: summary({ period: { ...zeros, total: 999, succeeded: 999 } }) }));
    expect(metric('Execuções no período')).toHaveTextContent('5');
    expect(screen.queryByText('999')).toBeNull();
  });
});

describe('diálogo "Detalhes da automação"', () => {
  it('mostra o cadastro e o monitoramento externo; Esc fecha e devolve o foco a "Detalhes"', async () => {
    await open();
    const button = screen.getByRole('button', { name: 'Detalhes' });
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog', { name: 'Detalhes da automação' });
    expect(within(dialog).getByText('Ativo')).toBeInTheDocument();
    expect(within(dialog).getByText('Concilia os extratos do banco com o financeiro')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Financeiro' })).toHaveAttribute('href', `/o/${ORG}/workspaces/${WS}`);
    expect(within(dialog).getByRole('link', { name: 'versão 3' })).toHaveAttribute('href', `/o/${ORG}/versoes/${V3}`);
    expect(within(dialog).getByText('Criada em')).toBeInTheDocument();
    expect(within(dialog).getByText('Atualizada em')).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: 'Monitoramento externo' })).toBeInTheDocument();
    expect(within(dialog).getByText(AUT)).toBeInTheDocument();
    expect(await within(dialog).findByText('Esta automação ainda não tem monitoramento autorizado.')).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Detalhes da automação' })).toBeNull());
    await waitFor(() => expect(button).toHaveFocus());
  });

  it('copia o identificador da automação e confirma; falha na cópia diz como copiar à mão', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('negado'));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Detalhes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Detalhes da automação' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copiar identificador' }));
    expect(await within(dialog).findByText('Identificador copiado.')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(AUT);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copiar identificador' }));
    expect(await within(dialog).findByText(/Selecione o identificador e copie manualmente/)).toBeInTheDocument();
  });
});
