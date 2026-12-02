/**
 * CATALOGO-SALDO-001, entrega E1 — Catálogo comercial (só leitura) e demandas gratuitas (contrato da API:
 * docs/catalogo-saldo-001/CONTRATO.md).
 *
 * Nada aqui cobra, credita, contrata ou concede licença. A solicitação de orçamento (demanda) leva uma `requestKey` gerada
 * pelo navegador: repetir com a MESMA chave devolve a mesma demanda; com a resposta perdida, a tela consulta
 * `getDemandByKey` antes de decidir repetir.
 */
import { sessionCsrf } from './auth';
import { request, type RequestOptions } from './http';
import { validated, type OperationId } from './validate';
import type { components } from './generated/nekkora-api-v1';

type S = components['schemas'];
export type CatalogOffer = S['CatalogOffer'];
export type CatalogPrice = S['CatalogPrice'];
export type Demand = S['Demand'];
export type DemandEvent = S['DemandEvent'];
export type DemandInput = S['DemandInput'];
export type DemandWorkspace = S['DemandWorkspace'];

const base = (org: string) => `/api/v1/o/${encodeURIComponent(org)}`;
const id = (v: string) => encodeURIComponent(v);

async function send<T>(org: string, operationId: OperationId, path: string, options: RequestOptions = {}): Promise<T> {
  const write = options.method && options.method !== 'GET';
  const { status, data } = await request<unknown>(`${base(org)}${path}`, write ? { ...options, csrf: await sessionCsrf(org) } : options);
  return validated<T>(operationId, data, status);
}

export function listCatalogOffers(org: string): Promise<{ items: CatalogOffer[] }> {
  return send(org, 'listCatalogOffers', '/catalog/offers');
}

export function getCatalogOffer(org: string, offerId: string): Promise<CatalogOffer> {
  return send(org, 'getCatalogOffer', `/catalog/offers/${id(offerId)}`);
}

/** Ambientes de trabalho em que a pessoa pode solicitar demandas (vazio: a tela não oferece a solicitação). */
export function listDemandWorkspaces(org: string): Promise<{ items: DemandWorkspace[] }> {
  return send(org, 'listDemandWorkspaces', '/demands/workspaces');
}

/** Solicitação gratuita (sem confirmação de identidade). 201 = nova; 200 = a mesma chave já tinha a demanda. */
export function requestDemand(org: string, body: DemandInput): Promise<Demand> {
  return send(org, 'requestDemand', '/demands', { method: 'POST', body });
}

export function listDemands(org: string, state: 'open' | 'all' = 'all'): Promise<{ items: Demand[] }> {
  return send(org, 'listDemands', `/demands?state=${state}`);
}

export function getDemand(org: string, demandId: string): Promise<Demand> {
  return send(org, 'getDemand', `/demands/${id(demandId)}`);
}

/** Resultado incerto: a demanda gravada com esta chave (404 = não foi gravada; repetir com a MESMA chave). */
export function getDemandByKey(org: string, requestKey: string): Promise<Demand> {
  return send(org, 'getDemandByKey', `/demands/by-key/${id(requestKey)}`);
}

export function cancelDemand(org: string, demandId: string): Promise<Demand> {
  return send(org, 'cancelDemand', `/demands/${id(demandId)}/cancel`, { method: 'POST', body: {} });
}
