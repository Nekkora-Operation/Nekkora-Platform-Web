import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { csrfStore } from '../../api/csrf';
import { createOperationRegistry, setOperationRegistryForTest } from '../../api/pendingOps';
import { sessionMemory } from '../../app/notices';
import { fakeLocks } from '../../test/fakeLocks';
import { renderApp } from '../../test/render';
import { RouteApi } from '../../test/routeApi';
import { recurrenceSummary } from './text';

/**
 * AGENDAMENTO-001 — Agendamentos na Web: navegação (só com a chave), lista com busca e filtro, campos por recorrência, dias da
 * semana acessíveis, resumo e próxima ocorrência DA API, criar/editar (com a revisão esperada), pausar/reativar/excluir/assumir,
 * mensagens de impedimento, histórico e origem da execução. Respostas conferidas contra o contrato (modo estrito).
 */
const ORG = '0a6e1f9c-3b2d-4c5e-8f71-2a9b3c4d5e6f';
const AUT = '7f8091a2-3b4c-4d5e-8f60-718293a4b5c6';
const WS = '5d6e7f80-1a2b-4c3d-8e4f-9a0b1c2d3e4f';
const V2 = '22222222-3333-4444-8555-666666666666';
const AG1 = '33333333-3333-4333-8333-333333333333';
const W1 = '11111111-1111-4111-8111-111111111111';
const SCH = '44444444-4444-4444-8444-444444444444';
const MEM = '66666666-6666-4666-8666-666666666666';
const X1 = '55555555-5555-4555-8555-555555555555';
const OCC = '77777777-7777-4777-8777-777777777777';
const T = '2026-12-01T10:00:00Z';
const NEXT = { at: '2026-12-02T11:30:00Z', localDateTime: '2026-12-02T08:30', timeZone: 'America/Sao_Paulo', nonexistentLocalTime: false };
const SLOW = { timeout: 8_000 };
/** O botão de confirmar do diálogo só vale depois de o diálogo conferir o registro da operação (assíncrono). */
async function confirmIn(d: HTMLElement, label: string) {
  const button = within(d).getByRole('button', { name: label });
  await waitFor(() => expect(button).toBeEnabled(), SLOW);
  fireEvent.click(button);
}

type Row = Record<string, unknown>;
let api: RouteApi;
let schedulesOn: boolean;

const schedule = (over: Row = {}, cfg: Row = {}): Row => ({
  scheduleId: SCH,
  workspaceId: WS,
  automationId: AUT,
  name: 'Fechamento',
  state: 'ACTIVE',
  pauseReason: null,
  pauseDetail: null,
  responsible: { membershipId: MEM, displayName: 'Ana', since: T, authorized: true },
  configuration: {
    revision: 3,
    recurrence: 'WEEKLY',
    date: null,
    weekdays: ['MONDAY', 'WEDNESDAY', 'FRIDAY'],
    time: '08:30',
    timeZone: 'America/Sao_Paulo',
    automationVersionId: V2,
    versionNumber: 2,
    agentId: AG1,
    agentName: 'Estação Financeiro',
    environmentMode: 'MANAGED',
    pythonVersion: '3.12.10',
    managedAuthorizationId: X1,
    savedAt: T,
    savedByMembershipId: MEM,
    savedByName: 'Ana',
    ...cfg,
  },
  nextOccurrence: NEXT,
  review: [],
  createdAt: T,
  updatedAt: T,
  canManage: true,
  ...over,
});

const preview = (over: Row = {}): Row => ({
  valid: true,
  problems: [],
  warnings: [],
  nextOccurrence: NEXT,
  versionNumber: 2,
  agentName: 'Estação Financeiro',
  pythonVersion: '3.12.10',
  toleranceSeconds: 60,
  offerMinutes: 5,
  ...over,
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
  schedulesOn = true;
  api.on('GET', `/api/v1/o/${ORG}/me`, 'getMe', () => ({
    status: 200,
    body: {
      accountType: 'internal',
      displayName: 'Ana',
      email: 'ana@empresa.com',
      organizationId: ORG,
      organizationActivationState: 'ATIVADA',
      remoteExecutionAvailable: true,
      managedEnvironmentAvailable: true,
      ...(schedulesOn ? { schedulesAvailable: true } : {}),
      stepUpMethod: 'totp',
    },
  }));
  api.on('GET', `/api/v1/o/${ORG}/me/permissions`, 'getMyPermissions', {
    status: 200,
    body: {
      organizationId: ORG,
      membershipId: MEM,
      organization: { roles: ['ORG_ADMIN'], permissions: [] },
      allWorkspaces: { permissions: ['automation.read', 'automation.execute', 'automation_schedule.read', 'automation_schedule.manage'] },
      hasWorkspaceAssignments: false,
    },
  });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/workspaces(\\?.*)?$`), 'listWorkspaces', {
    status: 200,
    body: { items: [{ workspaceId: WS, name: 'Financeiro', description: null, status: 'active', client: null, createdAt: T, updatedAt: T }], nextCursor: null },
  });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/me/permissions/workspaces`), 'listMyWorkspacePermissions', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/automations/${AUT}/versions`), 'listAutomationVersions', {
    status: 200,
    body: {
      items: [
        { automationVersionId: V2, versionNumber: 2, status: 'published', publishedAt: T, createdAt: T },
        { automationVersionId: X1, versionNumber: 3, status: 'draft', publishedAt: null, createdAt: T },
      ],
      nextCursor: null,
    },
  });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/workspaces/${WS}/remote-executions/candidates`), 'listRemoteExecutionCandidates', {
    status: 200,
    body: {
      items: [
        {
          agentId: AG1,
          agentName: 'Estação Financeiro',
          workerId: W1,
          workerName: 'Worker financeiro',
          requestable: true,
          missing: [],
          authorization: { authorizationId: X1, validUntil: '2027-01-01T00:00:00Z', status: 'VALID' },
          python: { environmentId: 'A'.repeat(43), pythonVersion: '3.12.10', inInventory: true, selectedAt: T },
          dependencyCheck: null,
          managedEnvironment: { compatible: true, authorized: 'CURRENT' },
        },
      ],
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const automationSchedules = (items: Row[], over: Row = {}) =>
  api.on('GET', `/api/v1/o/${ORG}/automations/${AUT}/schedules`, 'listAutomationSchedules', () => ({
    status: 200,
    body: { automationId: AUT, automationName: 'Relatório de pedidos', workspaceId: WS, workspaceName: 'Financeiro', canManage: true, cannotCreate: [], items, ...over },
  }));

describe('AGENDAMENTO-001: navegação e lista', () => {
  it('"Agendamentos" só aparece com a chave ligada', async () => {
    schedulesOn = false;
    api.on('GET', new RegExp(`/api/v1/o/${ORG}/schedules/automations`), 'listScheduleAutomations', { status: 200, body: { items: [] } });
    renderApp(`/o/${ORG}/conta`);
    await screen.findByRole('link', { name: 'Execuções' }, SLOW);
    expect(screen.queryByRole('link', { name: 'Agendamentos' })).toBeNull();
  });

  it('lista as automações com contagens, próxima ocorrência no fuso do agendamento e o que falta; busca e filtro vão para a API', async () => {
    const calls: string[] = [];
    api.on('GET', new RegExp(`/api/v1/o/${ORG}/schedules/automations`), 'listScheduleAutomations', (c) => {
      calls.push(c.url);
      return {
        status: 200,
        body: {
          items: [
            { automationId: AUT, automationName: 'Relatório de pedidos', workspaceId: WS, workspaceName: 'Financeiro', active: 2, paused: 1, nextOccurrence: NEXT, canManage: true, cannotCreate: [] },
            {
              automationId: X1,
              automationName: 'Rascunho',
              workspaceId: WS,
              workspaceName: 'Financeiro',
              active: 0,
              paused: 0,
              nextOccurrence: null,
              canManage: true,
              cannotCreate: ['NO_PUBLISHED_VERSION'],
            },
          ],
        },
      };
    });
    renderApp(`/o/${ORG}/agendamentos`);
    const table = await screen.findByRole('table', {}, SLOW);
    expect(screen.getByRole('link', { name: 'Agendamentos' })).toHaveAttribute('aria-current', 'page');
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('2 ativos');
    expect(rows[1]).toHaveTextContent('1 pausado');
    expect(rows[1]).toHaveTextContent(/quarta-feira, 02\/12\/2026, 08:30 — horário (padrão )?de Brasília/i);
    expect(rows[2]).toHaveTextContent('Nenhum');
    expect(rows[2]).toHaveTextContent('ainda não tem versão publicada');
    fireEvent.change(screen.getByLabelText('Buscar automação'), { target: { value: 'relat' } });
    fireEvent.submit(screen.getByRole('form', { name: 'Filtros de agendamentos' }));
    await waitFor(() => expect(calls.some((u) => u.includes('q=relat'))).toBe(true));
    fireEvent.change(screen.getByLabelText('Ambiente de trabalho'), { target: { value: WS } });
    await waitFor(() => expect(calls.some((u) => u.includes(`workspaceId=${WS}`))).toBe(true));
  });
});

describe('AGENDAMENTO-001: formulário', () => {
  it('campos por recorrência, dias acessíveis, resumo e próxima ocorrência da API; criar manda a configuração e o fuso', async () => {
    automationSchedules([]);
    const previews: Row[] = [];
    api.on('POST', `/api/v1/o/${ORG}/automations/${AUT}/schedules/preview`, 'previewSchedule', (c) => {
      previews.push(c.body as Row);
      const b = c.body as Row;
      const days = (b.weekdays as string[] | null) ?? [];
      return { status: 200, body: b.recurrence === 'WEEKLY' && days.length === 0 ? preview({ valid: false, nextOccurrence: null, problems: [{ field: 'weekdays', code: 'REQUIRED' }] }) : preview() };
    });
    let created: Row | null = null;
    api.on('POST', `/api/v1/o/${ORG}/automations/${AUT}/schedules`, 'createSchedule', (c) => {
      created = c.body as Row;
      return { status: 201, body: schedule() };
    });
    renderApp(`/o/${ORG}/agendamentos/${AUT}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Criar agendamento' }, SLOW));
    const d = await screen.findByRole('alertdialog');
    // dias da semana: o padrão; a data só em "Uma vez"
    expect(within(d).queryByLabelText('Data')).toBeNull();
    const seg = within(d).getByRole('button', { name: 'Segunda-feira' });
    expect(seg).toHaveAttribute('aria-pressed', 'false');
    expect(within(d).getByRole('group', { name: 'Dias da semana' })).toBeInTheDocument();
    // sem dias: o aviso fica junto do campo e não dá para confirmar
    expect(await within(d).findByText('Escolha pelo menos um dia.', {}, SLOW)).toBeInTheDocument();
    expect(within(d).getByRole('button', { name: 'Criar agendamento' })).toBeDisabled();
    fireEvent.change(within(d).getByLabelText(/^Nome/), { target: { value: 'Fechamento' } });
    fireEvent.change(within(d).getByLabelText(/^Versão/), { target: { value: V2 } });
    await waitFor(() => expect(within(d).getByRole('option', { name: 'Estação Financeiro (Worker financeiro)' })).toBeInTheDocument(), SLOW);
    // só versões publicadas
    expect(within(d).queryByRole('option', { name: 'Versão 3' })).toBeNull();
    fireEvent.change(within(d).getByLabelText(/^Máquina/), { target: { value: AG1 } });
    fireEvent.click(within(d).getByRole('radio', { name: /Ambiente por execução/ }));
    for (const day of ['Segunda-feira', 'Quarta-feira', 'Sexta-feira']) fireEvent.click(within(d).getByRole('button', { name: day }));
    expect(seg).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(within(d).getByLabelText(/^Horário/), { target: { value: '08:30' } });
    fireEvent.change(within(d).getByLabelText(/^Fuso horário/), { target: { value: 'America/Sao_Paulo' } });
    const resumo = within(d).getByRole('region', { name: 'Resumo do agendamento' });
    await waitFor(() => expect(resumo).toHaveTextContent(/Toda segunda, quarta e sexta, às 08:30 — horário (padrão )?de Brasília\./i), SLOW);
    expect(resumo).toHaveTextContent('Versão 2 · Estação Financeiro · Ambiente por execução.');
    expect(resumo).toHaveTextContent(/Próxima ocorrência: quarta-feira, 02\/12\/2026, 08:30 — horário (padrão )?de Brasília/i);
    expect(resumo).toHaveTextContent(/até 5 minutos depois do horário previsto. Isso não garante o início exato/);
    // "Uma vez" mostra a data e esconde os dias
    fireEvent.change(within(d).getByLabelText(/^Recorrência/), { target: { value: 'ONCE' } });
    expect(within(d).getByLabelText(/^Data/)).toBeInTheDocument();
    expect(within(d).queryByRole('group', { name: 'Dias da semana' })).toBeNull();
    fireEvent.change(within(d).getByLabelText(/^Recorrência/), { target: { value: 'WEEKLY' } });
    const confirm = within(d).getByRole('button', { name: 'Criar agendamento' });
    await waitFor(() => expect(confirm).toBeEnabled(), SLOW);
    fireEvent.click(confirm);
    await waitFor(() => expect(created).not.toBeNull(), SLOW);
    expect(created).toMatchObject({
      name: 'Fechamento',
      automationVersionId: V2,
      agentId: AG1,
      environmentMode: 'MANAGED',
      recurrence: 'WEEKLY',
      weekdays: ['MONDAY', 'WEDNESDAY', 'FRIDAY'],
      time: '08:30',
      timeZone: 'America/Sao_Paulo',
      active: true,
    });
    expect(await screen.findByText('Agendamento criado.')).toBeInTheDocument();
  });

  it('editar manda a revisão esperada e mantém o fuso salvo; outra pessoa alterou antes: nada gravado, campos mantidos', async () => {
    automationSchedules([schedule({}, { timeZone: 'America/Manaus' })]);
    api.on('POST', `/api/v1/o/${ORG}/automations/${AUT}/schedules/preview`, 'previewSchedule', { status: 200, body: preview() });
    let sent: Row | null = null;
    api.on('PUT', `/api/v1/o/${ORG}/schedules/${SCH}`, 'updateSchedule', (c) => {
      sent = c.body as Row;
      return { status: 409, body: { error: 'conflict', reason: 'schedule_changed' } };
    });
    renderApp(`/o/${ORG}/agendamentos/${AUT}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Editar' }, SLOW));
    const d = await screen.findByRole('alertdialog');
    expect(within(d).getByLabelText(/^Fuso horário/)).toHaveValue('America/Manaus');
    expect(within(d).queryByRole('radiogroup', { name: 'Situação inicial' })).toBeNull();
    fireEvent.change(within(d).getByLabelText(/^Nome/), { target: { value: 'Fechamento da manhã' } });
    const confirm = within(d).getByRole('button', { name: 'Salvar alterações' });
    await waitFor(() => expect(confirm).toBeEnabled(), SLOW);
    fireEvent.click(confirm);
    expect(await within(d).findByText(/Outra pessoa alterou este agendamento enquanto você editava. Nada foi gravado./, {}, SLOW)).toBeInTheDocument();
    expect(sent).toMatchObject({ expectedRevision: 3, name: 'Fechamento da manhã', timeZone: 'America/Manaus' });
    expect(within(d).getByLabelText(/^Nome/)).toHaveValue('Fechamento da manhã');
  });
});

describe('AGENDAMENTO-001: ações, impedimentos e histórico', () => {
  it('pausado por perda de autorização: o motivo, o aviso e "assumir" e "reativar" separados; a pausa explica que nada é cancelado', async () => {
    automationSchedules([
      schedule({ state: 'PAUSED', pauseReason: 'RESPONSIBLE_UNAUTHORIZED', nextOccurrence: null, responsible: { membershipId: MEM, displayName: 'Bia', since: T, authorized: false } }),
    ]);
    let took = 0;
    api.on('POST', `/api/v1/o/${ORG}/schedules/${SCH}/take-responsibility`, 'takeScheduleResponsibility', () => {
      took++;
      return { status: 200, body: schedule({ state: 'PAUSED', pauseReason: 'RESPONSIBLE_UNAUTHORIZED', nextOccurrence: null }) };
    });
    api.on('POST', `/api/v1/o/${ORG}/schedules/${SCH}/resume`, 'resumeSchedule', { status: 409, body: { error: 'conflict', reason: 'schedule_not_activatable' } });
    renderApp(`/o/${ORG}/agendamentos/${AUT}`);
    expect(await screen.findByText('Pausado: responsável sem autorização', {}, SLOW)).toBeInTheDocument();
    expect(screen.getByText(/Outra pessoa autorizada precisa assumir a responsabilidade e reativar/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Assumir a responsabilidade' }));
    let d = await screen.findByRole('alertdialog');
    expect(d).toHaveTextContent('Isso não reativa o agendamento.');
    await confirmIn(d, 'Assumir a responsabilidade');
    await waitFor(() => expect(took).toBe(1), SLOW);
    fireEvent.click(await screen.findByRole('button', { name: 'Reativar' }));
    d = await screen.findByRole('alertdialog');
    await confirmIn(d, 'Reativar');
    expect(await within(d).findByText(/não pode ser reativado agora/, {}, SLOW)).toBeInTheDocument();
  });

  it('excluir pede confirmação e diz que o histórico continua e a execução já solicitada não é cancelada', async () => {
    automationSchedules([schedule()]);
    let deleted = false;
    api.on('DELETE', `/api/v1/o/${ORG}/schedules/${SCH}`, 'deleteSchedule', () => {
      deleted = true;
      return { status: 204, body: null };
    });
    renderApp(`/o/${ORG}/agendamentos/${AUT}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Excluir' }, SLOW));
    const d = await screen.findByRole('alertdialog');
    expect(d).toHaveTextContent('o histórico continua disponível');
    expect(d).toHaveTextContent('Uma execução já solicitada não é cancelada');
    await confirmIn(d, 'Excluir');
    await waitFor(() => expect(deleted).toBe(true), SLOW);
  });

  it('revisão necessária: o Python mudou desde o salvamento e nada é adotado sozinho', async () => {
    automationSchedules([schedule({ state: 'PAUSED', pauseReason: 'REVIEW_REQUIRED', nextOccurrence: null, review: ['PYTHON_CHANGED'] })]);
    renderApp(`/o/${ORG}/agendamentos/${AUT}`);
    expect(await screen.findByText('Pausado: revisão necessária', {}, SLOW)).toBeInTheDocument();
    expect(screen.getByText(/O Python escolhido para esta máquina mudou.*nada é adotado sozinho/)).toBeInTheDocument();
  });

  it('histórico: horário previsto no fuso, solicitação criada com o andamento da execução (não "concluída") e link; não iniciada com o motivo; trilha do agendador', async () => {
    automationSchedules([schedule()]);
    api.on('GET', new RegExp(`/api/v1/o/${ORG}/schedules/${SCH}/occurrences`), 'listScheduleOccurrences', {
      status: 200,
      body: {
        items: [
          {
            occurrenceId: OCC,
            scheduledFor: '2026-12-01T11:30:00Z',
            timeZone: 'America/Sao_Paulo',
            localDateTime: '2026-12-01T08:30',
            processedAt: '2026-12-01T11:30:04Z',
            outcome: 'REQUESTED',
            reason: null,
            detail: null,
            execution: { remoteExecutionId: X1, state: 'RUNNING' },
            revision: 3,
            versionNumber: 2,
            agentName: 'Estação Financeiro',
            environmentMode: 'MANAGED',
            responsibleMembershipId: MEM,
          },
          {
            occurrenceId: SCH,
            scheduledFor: '2026-11-30T11:30:00Z',
            timeZone: 'America/Sao_Paulo',
            localDateTime: '2026-11-30T08:30',
            processedAt: '2026-11-30T11:33:00Z',
            outcome: 'NOT_STARTED',
            reason: 'MISSED',
            detail: null,
            execution: null,
            revision: 2,
            versionNumber: 1,
            agentName: 'Estação Financeiro',
            environmentMode: 'PREPARED',
            responsibleMembershipId: MEM,
          },
        ],
        nextBefore: null,
      },
    });
    api.on('GET', `/api/v1/o/${ORG}/schedules/${SCH}/events`, 'listScheduleEvents', {
      status: 200,
      body: { items: [{ eventId: OCC, act: 'AUTO_PAUSED', at: T, actorMembershipId: null, actorName: null, revision: 3, details: { reason: 'RESPONSIBLE_UNAUTHORIZED' } }] },
    });
    renderApp(`/o/${ORG}/agendamentos/${AUT}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Ver o histórico das ocorrências' }, SLOW));
    const hist = await screen.findByRole('region', { name: 'Histórico de Fechamento' }, SLOW);
    const rows = within(hist).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(/terça-feira, 01\/12\/2026, 08:30 — horário (padrão )?de Brasília/i);
    expect(rows[1]).toHaveTextContent('Solicitação criada');
    expect(rows[1]).not.toHaveTextContent('Concluída');
    expect(within(rows[1]).getByRole('link', { name: 'Abrir a execução' })).toHaveAttribute('href', `/o/${ORG}/execucoes-remotas/${X1}`);
    expect(rows[1]).toHaveTextContent('Versão 2 · Estação Financeiro · Ambiente por execução');
    expect(rows[2]).toHaveTextContent('Não iniciada');
    expect(rows[2]).toHaveTextContent(/Horário perdido/);
    expect(rows[2]).toHaveTextContent('Versão 1');
    const atos = await screen.findByRole('region', { name: 'Atos de Fechamento' }, SLOW);
    expect(atos).toHaveTextContent('Pausado automaticamente');
    expect(atos).toHaveTextContent('Agendador (automático)');
  });
});

describe('AGENDAMENTO-001: resumo', () => {
  it('frases do resumo', () => {
    // o nome do fuso vem do Intl (varia com os dados de fuso do ambiente: "horário de Brasília" ou "horário padrão de Brasília")
    expect(recurrenceSummary({ recurrence: 'DAILY', time: '07:00', timeZone: 'America/Sao_Paulo' })).toMatch(/^Todos os dias, às 07:00 — horário (padrão )?de Brasília\.$/);
    expect(recurrenceSummary({ recurrence: 'ONCE', date: '2026-12-24', time: '18:00', timeZone: 'America/Sao_Paulo' })).toMatch(
      /^Uma vez, em 24\/12\/2026, às 18:00 — horário (padrão )?de Brasília\.$/,
    );
    expect(recurrenceSummary({ recurrence: 'WEEKLY', weekdays: ['SATURDAY', 'SUNDAY'], time: '10:00', timeZone: 'America/Sao_Paulo' })).toMatch(
      /^Todo domingo e sábado, às 10:00 — horário (padrão )?de Brasília\.$/,
    );
  });
});
