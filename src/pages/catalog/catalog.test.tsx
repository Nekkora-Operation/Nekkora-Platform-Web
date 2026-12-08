import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { csrfStore } from '../../api/csrf';
import { createOperationRegistry, setOperationRegistryForTest } from '../../api/pendingOps';
import { sessionMemory } from '../../app/notices';
import { fakeLocks } from '../../test/fakeLocks';
import { renderApp } from '../../test/render';
import { RouteApi } from '../../test/routeApi';
import { formatBRL, priceText } from './text';

/**
 * CATALOGO-SALDO-001 (E1) — Catálogo e Demandas na Web: menu só com a chave; preço em centavos; oferta de contratação SEM botão;
 * solicitação de orçamento só com ambiente permitido, com validação, chave idempotente e conferência pela chave no resultado
 * incerto; oferta alterada; cancelar. Respostas conferidas contra o contrato (modo estrito).
 */
const ORG = '0a6e1f9c-3b2d-4c5e-8f71-2a9b3c4d5e6f';
const WS = '5d6e7f80-1a2b-4c3d-8e4f-9a0b1c2d3e4f';
const MEM = '66666666-6666-4666-8666-666666666666';
const MON = '11111111-1111-4111-8111-111111111111';
const PIL = '22222222-2222-4222-8222-222222222222';
const DEM = '33333333-3333-4333-8333-333333333333';
const T = '2026-12-02T10:00:00Z';
const SLOW = { timeout: 8_000 };

type Row = Record<string, unknown>;
let api: RouteApi;
let catalogOn: boolean;
let demandWorkspaces: Row[];

const monitor: Row = {
  offerId: MON,
  code: 'monitor',
  kind: 'CONTRACT',
  version: 1,
  title: 'Nekkora Monitor',
  summary: 'Monitoração das automações em produção.',
  description: 'Acompanhamento das execuções e alertas.',
  includes: ['Painel de execuções'],
  requirements: ['Automação publicada'],
  additionalCosts: ['Hospedagem não inclusa'],
  price: { mode: 'FIXED', amountCents: 7500, currency: 'BRL', unit: 'por automação por mês' },
  availability: 'CONTRACTING_NOT_AVAILABLE',
};
const piloto = (over: Row = {}): Row => ({
  offerId: PIL,
  code: 'ai-piloto',
  kind: 'QUOTE',
  version: 1,
  title: 'Nekkora AI Piloto',
  summary: 'Desenvolvimento de uma automação sob orçamento.',
  description: 'Levantamento, desenvolvimento e entrega.',
  includes: ['Levantamento do processo'],
  requirements: [],
  additionalCosts: [],
  price: { mode: 'FROM', amountCents: 10000, currency: 'BRL', unit: 'por automação' },
  availability: 'REQUEST_QUOTE',
  ...over,
});
const demand = (over: Row = {}): Row => ({
  demandId: DEM,
  state: 'SUBMITTED',
  workspaceId: WS,
  workspaceName: 'Financeiro',
  offer: { offerId: PIL, code: 'ai-piloto', version: 1, title: 'Nekkora AI Piloto' },
  title: 'Conciliação de notas',
  description: 'Automatizar a conciliação das notas fiscais recebidas.',
  requestedBy: { membershipId: MEM, displayName: 'Ana' },
  cancelledBy: null,
  closingNote: null,
  createdAt: T,
  updatedAt: T,
  closedAt: null,
  events: [{ act: 'SUBMITTED', at: T, actor: { membershipId: MEM, displayName: 'Ana' } }],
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
  catalogOn = true;
  demandWorkspaces = [{ workspaceId: WS, name: 'Financeiro' }];
  api.on('GET', `/api/v1/o/${ORG}/me`, 'getMe', () => ({
    status: 200,
    body: {
      accountType: 'internal',
      displayName: 'Ana',
      email: 'ana@empresa.com',
      organizationId: ORG,
      organizationActivationState: 'ATIVADA',
      ...(catalogOn ? { catalogAvailable: true } : {}),
      stepUpMethod: 'totp',
    },
  }));
  api.on('GET', `/api/v1/o/${ORG}/me/permissions`, 'getMyPermissions', {
    status: 200,
    body: {
      organizationId: ORG,
      membershipId: MEM,
      organization: { roles: [], permissions: [] },
      allWorkspaces: { permissions: [] },
      hasWorkspaceAssignments: true,
    },
  });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/workspaces(\\?.*)?$`), 'listWorkspaces', {
    status: 200,
    body: { items: [{ workspaceId: WS, name: 'Financeiro', description: null, status: 'active', client: null, createdAt: T, updatedAt: T }], nextCursor: null },
  });
  api.on('GET', new RegExp(`/api/v1/o/${ORG}/me/permissions/workspaces`), 'listMyWorkspacePermissions', { status: 200, body: { items: [], nextCursor: null } });
  api.on('GET', `/api/v1/o/${ORG}/demands/workspaces`, 'listDemandWorkspaces', () => ({ status: 200, body: { items: demandWorkspaces } }));
  api.on('GET', `/api/v1/o/${ORG}/catalog/offers`, 'listCatalogOffers', { status: 200, body: { items: [monitor, piloto()] } });
  api.on('GET', `/api/v1/o/${ORG}/catalog/offers/${MON}`, 'getCatalogOffer', { status: 200, body: monitor });
});
afterEach(() => vi.unstubAllGlobals());

const dialog = () => screen.getByRole('alertdialog');

async function openForm() {
  renderApp(`/o/${ORG}/catalogo/${PIL}`);
  fireEvent.click(await screen.findByRole('button', { name: 'Solicitar orçamento' }, SLOW));
  const d = await screen.findByRole('alertdialog');
  fireEvent.change(within(d).getByLabelText(/^Título/), { target: { value: 'Conciliação de notas' } });
  fireEvent.change(within(d).getByLabelText(/^Descreva a necessidade/), { target: { value: 'Automatizar a conciliação das notas fiscais recebidas.' } });
  return d;
}

async function send(d: HTMLElement) {
  const button = within(d).getByRole('button', { name: 'Enviar solicitação' });
  await waitFor(() => expect(button).toBeEnabled(), SLOW);
  fireEvent.click(button);
}

describe('CATALOGO-SALDO-001: preço', () => {
  it('formatBRL: centavos inteiros em reais; modos de preço', () => {
    const plain = (s: string) => s.replace(/ /g, ' ');
    expect(plain(formatBRL(7500))).toBe('R$ 75,00');
    expect(plain(formatBRL(123456789))).toBe('R$ 1.234.567,89');
    expect(() => formatBRL(1.5)).toThrow();
    expect(plain(priceText({ mode: 'FIXED', amountCents: 7500, currency: 'BRL', unit: 'por automação por mês' }))).toBe('R$ 75,00 por automação por mês');
    expect(plain(priceText({ mode: 'FROM', amountCents: 10000, currency: 'BRL', unit: 'por automação' }))).toBe('a partir de R$ 100,00 por automação');
    expect(priceText({ mode: 'ON_QUOTE', amountCents: null, currency: 'BRL', unit: null })).toBe('Sob orçamento');
  });
});

describe('CATALOGO-SALDO-001: menu e catálogo', () => {
  it('"Catálogo" e "Demandas" só aparecem com a chave ligada', async () => {
    catalogOn = false;
    renderApp(`/o/${ORG}/conta`);
    await screen.findByRole('link', { name: 'Execuções' }, SLOW);
    expect(screen.queryByRole('link', { name: 'Catálogo' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Demandas' })).toBeNull();
    expect(api.sent('GET', `/api/v1/o/${ORG}/demands/workspaces`)).toHaveLength(0);
  });

  it('sem ambiente para solicitar: "Catálogo" aparece e "Demandas" não', async () => {
    demandWorkspaces = [];
    renderApp(`/o/${ORG}/catalogo`);
    expect(await screen.findByRole('link', { name: 'Catálogo' }, SLOW)).toHaveAttribute('aria-current', 'page');
    await waitFor(() => expect(api.sent('GET', `/api/v1/o/${ORG}/demands/workspaces`).length).toBeGreaterThan(0));
    expect(screen.queryByRole('link', { name: 'Demandas' })).toBeNull();
  });

  it('lista as ofertas com o preço; a contratação aparece como indisponível, sem botão de contratar', async () => {
    renderApp(`/o/${ORG}/catalogo`);
    const card = await screen.findByRole('article', { name: 'Nekkora Monitor' }, SLOW);
    expect(card).toHaveTextContent(/R\$\s75,00 por automação por mês/);
    expect(card).toHaveTextContent('Contratação ainda não disponível pela Platform. Fale com a Nekkora pelo atendimento.');
    expect(screen.getByRole('article', { name: 'Nekkora AI Piloto' })).toHaveTextContent(/a partir de R\$\s100,00 por automação/);
    expect(await screen.findByRole('link', { name: 'Demandas' }, SLOW)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /contratar/i })).toBeNull();
  });

  it('detalhe da oferta de contratação: custos adicionais, nenhum botão (nem de orçamento)', async () => {
    renderApp(`/o/${ORG}/catalogo/${MON}`);
    expect(await screen.findByRole('region', { name: 'Custos adicionais' }, SLOW)).toHaveTextContent('Hospedagem não inclusa');
    expect(screen.getByText('Contratação ainda não disponível pela Platform. Fale com a Nekkora pelo atendimento.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /contratar/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Solicitar orçamento' })).toBeNull();
    expect(document.body).not.toHaveTextContent(/pagamento|saldo|cobrança/i);
  });

  it('oferta sob orçamento sem ambiente permitido: sem "Solicitar orçamento"', async () => {
    demandWorkspaces = [];
    api.on('GET', `/api/v1/o/${ORG}/catalog/offers/${PIL}`, 'getCatalogOffer', { status: 200, body: piloto() });
    renderApp(`/o/${ORG}/catalogo/${PIL}`);
    expect(await screen.findByText(/feita por quem administra a organização ou um ambiente de trabalho/, {}, SLOW)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Solicitar orçamento' })).toBeNull();
  });
});

describe('CATALOGO-SALDO-001: solicitar orçamento', () => {
  beforeEach(() => {
    api.on('GET', `/api/v1/o/${ORG}/catalog/offers/${PIL}`, 'getCatalogOffer', { status: 200, body: piloto() });
    api.on('GET', `/api/v1/o/${ORG}/demands/${DEM}`, 'getDemand', { status: 200, body: demand() });
  });

  it('validação: título e descrição curtos não deixam enviar; envia a versão vista, o ambiente e a chave; abre a demanda', async () => {
    let body: Row | null = null;
    api.on('POST', `/api/v1/o/${ORG}/demands`, 'requestDemand', (c) => {
      body = c.body as Row;
      return { status: 201, body: demand() };
    });
    renderApp(`/o/${ORG}/catalogo/${PIL}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Solicitar orçamento' }, SLOW));
    const d = await screen.findByRole('alertdialog');
    expect(within(d).getByText('A solicitação é gratuita e não gera cobrança, contrato nem licença.')).toBeInTheDocument();
    fireEvent.change(within(d).getByLabelText(/^Título/), { target: { value: 'Abc' } });
    fireEvent.change(within(d).getByLabelText(/^Descreva a necessidade/), { target: { value: 'curta' } });
    expect(within(d).getByText('Use de 5 a 120 caracteres.')).toBeInTheDocument();
    expect(within(d).getByText(/pelo menos 20 caracteres/)).toBeInTheDocument();
    expect(within(d).getByRole('button', { name: 'Enviar solicitação' })).toBeDisabled();
    fireEvent.change(within(d).getByLabelText(/^Título/), { target: { value: '  Conciliação de notas ' } });
    fireEvent.change(within(d).getByLabelText(/^Descreva a necessidade/), { target: { value: 'Automatizar a conciliação das notas fiscais recebidas.' } });
    await send(d);
    expect(await screen.findByRole('heading', { name: 'Conciliação de notas' }, SLOW)).toBeInTheDocument();
    expect(body).toMatchObject({ offerId: PIL, offerVersion: 1, workspaceId: WS, title: 'Conciliação de notas' });
    expect((body as unknown as Row).requestKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('resultado incerto: consulta a demanda pela chave antes de qualquer repetição; encontrada, abre a demanda sem reenviar', async () => {
    const keys: string[] = [];
    api.on('POST', `/api/v1/o/${ORG}/demands`, 'requestDemand', (c) => {
      keys.push((c.body as Row).requestKey as string);
      return 'network';
    });
    api.on('GET', new RegExp(`/api/v1/o/${ORG}/demands/by-key/`), 'getDemandByKey', (c) => {
      expect(c.path.endsWith(`/by-key/${keys[0]}`)).toBe(true);
      return { status: 200, body: demand() };
    });
    await send(await openForm());
    expect(await screen.findByRole('heading', { name: 'Conciliação de notas' }, SLOW)).toBeInTheDocument();
    expect(keys).toHaveLength(1);
  });

  it('resultado incerto e a chave não tem demanda: só a pessoa libera, e a nova tentativa usa a MESMA chave', async () => {
    const keys: string[] = [];
    api.on('POST', `/api/v1/o/${ORG}/demands`, 'requestDemand', (c, n) => {
      keys.push((c.body as Row).requestKey as string);
      return n === 0 ? 'network' : { status: 201, body: demand() };
    });
    api.on('GET', new RegExp(`/api/v1/o/${ORG}/demands/by-key/`), 'getDemandByKey', { status: 404, body: { error: 'not_found' } });
    const d = await openForm();
    await send(d);
    expect(await within(d).findByText(/Conferido agora: a Platform não mostra este ato em vigor/, {}, SLOW)).toBeInTheDocument();
    expect(within(dialog()).getByRole('button', { name: 'Enviar solicitação' })).toBeDisabled();
    expect(keys).toHaveLength(1);
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Liberar nova tentativa' }));
    await send(dialog());
    expect(await screen.findByRole('heading', { name: 'Conciliação de notas' }, SLOW)).toBeInTheDocument();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('a oferta mudou: avisa, nada é enviado de novo e a oferta é relida', async () => {
    api.on('POST', `/api/v1/o/${ORG}/demands`, 'requestDemand', { status: 409, body: { error: 'conflict', reason: 'offer_unavailable' } });
    const before = api.sent('GET', `/api/v1/o/${ORG}/catalog/offers/${PIL}`).length;
    await send(await openForm());
    expect(await screen.findByText('A oferta mudou ou foi retirada. Revise a versão atual antes de solicitar.', {}, SLOW)).toBeInTheDocument();
    await waitFor(() => expect(api.sent('GET', `/api/v1/o/${ORG}/catalog/offers/${PIL}`).length).toBeGreaterThan(before));
    expect(api.sent('POST', `/api/v1/o/${ORG}/demands`)).toHaveLength(1);
  });
});

describe('CATALOGO-SALDO-001: demandas', () => {
  it('lista com situação, oferta e versão; filtro Abertas/Todas vai para a API', async () => {
    api.on('GET', `/api/v1/o/${ORG}/demands`, 'listDemands', {
      status: 200,
      body: { items: [{ ...demand(), events: null }, { ...demand({ demandId: '44444444-4444-4444-8444-444444444444', state: 'IN_REVIEW', title: 'Outra' }), events: null }] },
    });
    renderApp(`/o/${ORG}/demandas`);
    const table = await screen.findByRole('table', {}, SLOW);
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Recebida');
    expect(rows[1]).toHaveTextContent('Nekkora AI Piloto (versão 1)');
    expect(rows[2]).toHaveTextContent('Em análise');
    expect(api.calls.some((c) => c.url.includes('/demands?state=open'))).toBe(true);
    fireEvent.change(screen.getByLabelText('Situação'), { target: { value: 'todas' } });
    await waitFor(() => expect(api.calls.some((c) => c.url.includes('state=all'))).toBe(true));
  });

  it('detalhe com a resposta da Nekkora e a trilha; encerrada não oferece cancelar', async () => {
    api.on('GET', `/api/v1/o/${ORG}/demands/${DEM}`, 'getDemand', {
      status: 200,
      body: demand({
        state: 'CLOSED',
        closingNote: 'Orçamento enviado pelo atendimento.',
        closedAt: T,
        events: [
          { act: 'SUBMITTED', at: T, actor: { membershipId: MEM, displayName: 'Ana' } },
          { act: 'REVIEW_STARTED', at: T, actor: null },
          { act: 'CLOSED', at: T, actor: null },
        ],
      }),
    });
    renderApp(`/o/${ORG}/demandas/${DEM}`);
    expect(await screen.findByRole('region', { name: 'Resposta da Nekkora' }, SLOW)).toHaveTextContent('Orçamento enviado pelo atendimento.');
    const trail = screen.getByRole('region', { name: 'Histórico da demanda' });
    expect(within(trail).getAllByRole('listitem')[1]).toHaveTextContent(/Em análise.*Nekkora/);
    expect(screen.queryByRole('button', { name: 'Cancelar solicitação' })).toBeNull();
  });

  it('cancelar: confirma, cancela e relê', async () => {
    let state = 'SUBMITTED';
    api.on('GET', `/api/v1/o/${ORG}/demands/${DEM}`, 'getDemand', () => ({ status: 200, body: demand({ state, ...(state === 'CANCELLED' ? { closedAt: T, cancelledBy: { membershipId: MEM, displayName: 'Ana' } } : {}) }) }));
    api.on('POST', `/api/v1/o/${ORG}/demands/${DEM}/cancel`, 'cancelDemand', () => {
      state = 'CANCELLED';
      return { status: 200, body: demand({ state: 'CANCELLED', closedAt: T, cancelledBy: { membershipId: MEM, displayName: 'Ana' } }) };
    });
    renderApp(`/o/${ORG}/demandas/${DEM}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar solicitação' }, SLOW));
    const d = await screen.findByRole('alertdialog');
    const confirm = within(d).getByRole('button', { name: 'Cancelar solicitação' });
    await waitFor(() => expect(confirm).toBeEnabled(), SLOW);
    fireEvent.click(confirm);
    expect(await screen.findByText('Solicitação cancelada.', {}, SLOW)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancelar solicitação' })).toBeNull());
    expect(screen.getByText('Cancelada por')).toBeInTheDocument();
  });

  it('cancelar uma demanda que a Nekkora acabou de encerrar: 409 demand_closed, avisa e relê', async () => {
    let state = 'IN_REVIEW';
    api.on('GET', `/api/v1/o/${ORG}/demands/${DEM}`, 'getDemand', () => ({
      status: 200,
      body: demand({ state, ...(state === 'CLOSED' ? { closedAt: T, closingNote: 'Atendida por outro canal.' } : {}) }),
    }));
    api.on('POST', `/api/v1/o/${ORG}/demands/${DEM}/cancel`, 'cancelDemand', () => {
      state = 'CLOSED';
      return { status: 409, body: { error: 'conflict', reason: 'demand_closed' } };
    });
    renderApp(`/o/${ORG}/demandas/${DEM}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar solicitação' }, SLOW));
    const d = await screen.findByRole('alertdialog');
    const confirm = within(d).getByRole('button', { name: 'Cancelar solicitação' });
    await waitFor(() => expect(confirm).toBeEnabled(), SLOW);
    fireEvent.click(confirm);
    expect(await within(d).findByText(/Esta demanda já foi cancelada ou encerrada/, {}, SLOW)).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Resposta da Nekkora' }, SLOW)).toHaveTextContent('Atendida por outro canal.');
  });
});
