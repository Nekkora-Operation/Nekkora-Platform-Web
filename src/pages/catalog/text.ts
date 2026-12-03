import type { CatalogPrice, Demand, DemandEvent } from '../../api/catalog';

/**
 * CATALOGO-SALDO-001 (E1) — textos do Catálogo e das Demandas. Valores chegam em CENTAVOS inteiros (BRL); a divisão por 100
 * acontece só aqui, para exibir. Nada nesta entrega fala em pagamento, saldo, cobrança ou contrato assinado.
 */
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** Centavos inteiros → "R$ 75,00" (só exibição). */
export function formatBRL(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error('valor em centavos inválido');
  return BRL.format(cents / 100);
}

export function priceText(price: CatalogPrice): string {
  if (price.mode === 'ON_QUOTE' || price.amountCents == null) return 'Sob orçamento';
  const value = formatBRL(price.amountCents);
  const unit = price.unit ? ` ${price.unit}` : '';
  return price.mode === 'FROM' ? `a partir de ${value}${unit}` : `${value}${unit}`;
}

export const CATALOG_TEXT = {
  CONTRACTING_NOT_AVAILABLE: 'Contratação ainda não disponível pela Platform. Fale com a Nekkora pelo atendimento.',
  FREE_REQUEST: 'A solicitação é gratuita e não gera cobrança, contrato nem licença.',
  OFFER_UNAVAILABLE: 'A oferta mudou ou foi retirada. Revise a versão atual antes de solicitar.',
  DEMAND_CLOSED: 'Esta demanda já foi cancelada ou encerrada. A página foi atualizada.',
} as const;

export const DEMAND_STATE: Record<Demand['state'], { label: string; tone: 'info' | 'warning' | 'neutral' | 'success' }> = {
  SUBMITTED: { label: 'Recebida', tone: 'info' },
  IN_REVIEW: { label: 'Em análise', tone: 'warning' },
  CANCELLED: { label: 'Cancelada', tone: 'neutral' },
  CLOSED: { label: 'Encerrada', tone: 'success' },
};

export const DEMAND_ACT: Record<DemandEvent['act'], string> = {
  SUBMITTED: 'Solicitada',
  REVIEW_STARTED: 'Em análise',
  CANCELLED: 'Cancelada',
  CLOSED: 'Encerrada',
};

export const isOpenDemand = (d: Demand) => d.state === 'SUBMITTED' || d.state === 'IN_REVIEW';

/** Limites do formulário (os mesmos da API). */
export const TITLE_MIN = 5;
export const TITLE_MAX = 120;
export const DESCRIPTION_MIN = 20;
export const DESCRIPTION_MAX = 4000;
