import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEV_ORG } from '../mock/contract';
import { stableUuid } from '../mock/product';
import { Authenticator } from '../mock/totp';
import { signIn } from './support/app';

/**
 * AMBIENTE-UI-002 no navegador, contra a API SIMULADA (mock/): as automações do ambiente em cards.
 * Ambientes do simulador usados: "Sandbox da equipe" (0), "Integrações legadas" (1, arquivada), "Logística" (2),
 * "Financeiro — Conciliação" (3, uma sem versão publicada), "Operações" (3, uma suspensa) e "Atendimento" (5, nomes longos).
 * Confere a grade (duas colunas no desktop, uma no celular e no zoom de 200%; o último card de quantidade ímpar com a
 * largura de uma coluna), a ordem de leitura, o conteúdo de cada card, nomes longos sem sobrepor a situação, a navegação
 * pelo teclado com foco visível, nenhuma leitura por card, e axe nos três temas.
 * Capturas: na pasta do teste e, se AMBIENTE_UI_CAPTURAS estiver definido, também nela.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:4173';
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const ws = (k: string) => stableUuid(`dev:ws:${k}`);
const org = (p = '') => `/o/${DEV_ORG}${p}`;
const LIST = 'Automações do ambiente de trabalho';

async function enterAdmin(page: Page) {
  const res = await fetch(`${BASE}/__mock/accounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ org: DEV_ORG, mfa: true, orgRoles: ['ORG_ADMIN'], displayName: 'Admin Cards' }),
  });
  if (!res.ok) throw new Error(`controle do mock falhou: accounts (${res.status})`);
  const acc = (await res.json()) as { org: string; userId: string; email: string; totpSecret: string };
  await signIn(page, { org: acc.org, userId: acc.userId, email: acc.email });
  await expect(page).toHaveURL(`/o/${acc.org}/mfa`);
  await page.getByLabel(/Código de autenticação/).fill(await new Authenticator(acc.totpSecret).next());
  await expect(page.getByRole('heading', { name: 'Olá, Admin Cards' })).toBeVisible();
}

/** Navegação dentro do app (sem recarregar): o BrowserRouter escuta o popstate. */
async function goInApp(page: Page, to: string) {
  await page.evaluate((url) => {
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  }, to);
}

async function capture(page: Page, name: string) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
  const dir = process.env.AMBIENTE_UI_CAPTURAS;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
  }
}

async function audit(page: Page, name: string) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async () => {
    // @ts-expect-error axe injetado acima
    const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] });
    return r.violations.map((v: { id: string; nodes: { target: string[] }[] }) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  });
  expect(violations, `axe em ${name}`).toEqual([]);
  await capture(page, name);
}

const cards = (page: Page) => page.getByRole('list', { name: LIST }).getByRole('listitem');
const box = async (l: Locator) => (await l.boundingBox())!;
const noHScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** Abre o ambiente e devolve os nomes na ordem em que a API os devolveu. */
async function openWs(page: Page, key: string, title: string): Promise<string[]> {
  const response = page.waitForResponse((r) => r.url().includes(`/workspaces/${ws(key)}/automations`) && r.request().method() === 'GET');
  await goInApp(page, org(`/workspaces/${ws(key)}`));
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  const body = (await (await response).json()) as { items: { name: string }[] };
  return body.items.map((a) => a.name);
}

/** Colunas da grade: quantos x distintos os cards ocupam. */
async function columns(page: Page) {
  const xs = new Set<number>();
  for (const c of await cards(page).all()) xs.add(Math.round((await box(c)).x));
  return xs.size;
}

test('desktop: 0, 1, 2 e 3 automações; duas colunas, ímpar com largura de uma coluna, ordem de leitura e conteúdo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const urls: string[] = [];
  page.on('request', (r) => r.url().includes('/api/v1/') && urls.push(new URL(r.url()).pathname));
  await enterAdmin(page);

  // zero: o estado vazio de sempre
  await openWs(page, 'vazio', 'Sandbox da equipe');
  await expect(page.getByText('Nenhuma automação neste ambiente de trabalho.')).toBeVisible();
  await expect(page.getByRole('list', { name: LIST })).toHaveCount(0);

  // uma (arquivada): largura de uma coluna, não a da grade inteira
  await openWs(page, 'legado', 'Integrações legadas');
  await expect(cards(page)).toHaveCount(1);
  const grid = await box(page.getByRole('list', { name: LIST }));
  const one = await box(cards(page).first());
  expect(one.width).toBeLessThan(grid.width * 0.55);
  await expect(cards(page).first().getByText('Arquivado')).toBeVisible();
  await capture(page, 'desktop-1-automacao');

  // duas: lado a lado
  await openWs(page, 'logistica', 'Logística');
  await expect(cards(page)).toHaveCount(2);
  const [a, b] = [await box(cards(page).nth(0)), await box(cards(page).nth(1))];
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  expect(b.x).toBeGreaterThan(a.x + a.width);
  await capture(page, 'desktop-2-automacoes');

  // três: duas na primeira linha, a terceira embaixo, à esquerda, com a largura de uma coluna
  const names = await openWs(page, 'financeiro', 'Financeiro — Conciliação');
  await expect(cards(page)).toHaveCount(3);
  expect(await columns(page)).toBe(2);
  const [c0, c1, c2] = [await box(cards(page).nth(0)), await box(cards(page).nth(1)), await box(cards(page).nth(2))];
  expect(Math.abs(c0.y - c1.y)).toBeLessThan(2);
  expect(c2.y).toBeGreaterThan(c0.y + c0.height - 1);
  expect(Math.abs(c2.x - c0.x)).toBeLessThan(2);
  expect(Math.abs(c2.width - c0.width)).toBeLessThan(2);
  // ordem alfabética da API, lida da esquerda para a direita e de cima para baixo
  expect(await cards(page).getByRole('heading', { level: 3 }).allInnerTexts()).toEqual(names);
  // conteúdo: nome como link, situação, versão ou "Nenhuma versão publicada", última atualização
  for (const card of await cards(page).all()) {
    await expect(card.getByRole('heading', { level: 3 }).getByRole('link')).toHaveAttribute('href', /\/automacoes\//);
    await expect(card.getByText(/^(Ativo|Suspenso|Arquivado)$/)).toBeVisible();
    await expect(card.getByText(/^Atualizada em /)).toBeVisible();
  }
  await expect(cards(page).filter({ hasText: 'Exportação para auditoria (rascunho)' }).getByText('Nenhuma versão publicada')).toBeVisible();
  await expect(cards(page).filter({ hasText: 'Conciliação bancária diária' }).getByText(/^Versão 3 publicada em /)).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  await capture(page, 'desktop-3-automacoes');

  // estados diferentes (uma suspensa)
  await openWs(page, 'operacoes', 'Operações');
  await expect(cards(page).filter({ hasText: 'Relatório de capacidade' }).getByText('Suspenso')).toBeVisible();
  await capture(page, 'desktop-estados');

  // nenhuma leitura por card (automação ou versões); só a lista do ambiente
  expect(urls.filter((u) => /\/automations\/[^/]+$|\/versions/.test(u))).toEqual([]);
});

test('nomes longos quebram sem sobrepor a situação; navegação pelo nome com o teclado e foco visível', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enterAdmin(page);
  await openWs(page, 'atendimento', 'Atendimento');
  await expect(cards(page)).toHaveCount(5);
  for (const card of await cards(page).all()) {
    const title = await box(card.getByRole('heading', { level: 3 }));
    const status = await box(card.getByText(/^(Ativo|Suspenso|Arquivado)$/));
    expect(title.x + title.width <= status.x || title.y + title.height <= status.y).toBe(true);
  }
  // quinta (ímpar): largura de uma coluna
  const [first, last] = [await box(cards(page).nth(0)), await box(cards(page).nth(4))];
  expect(Math.abs(last.width - first.width)).toBeLessThan(2);
  await capture(page, 'desktop-nomes-longos');

  // teclado: o link do primeiro card recebe o foco com contorno visível e abre a automação
  const link = cards(page).first().getByRole('link');
  const name = (await link.innerText()).trim();
  await page.getByRole('link', { name: 'Ver execuções deste ambiente' }).focus();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  const ring = await link.evaluate((el) => {
    const cs = getComputedStyle(el);
    return (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow !== '' && cs.boxShadow !== 'none');
  });
  expect(ring).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page).toHaveURL(/\/automacoes\//);
});

test('celular (375 px) e zoom de 200% (640 × 400): uma coluna, sem rolagem horizontal', async ({ page }) => {
  await enterAdmin(page);
  for (const [name, size] of [
    ['celular', { width: 375, height: 812 }],
    ['zoom-200', { width: 640, height: 400 }],
  ] as const) {
    await page.setViewportSize(size);
    for (const [key, title] of [
      ['financeiro', 'Financeiro — Conciliação'],
      ['atendimento', 'Atendimento'],
    ] as const) {
      await openWs(page, key, title);
      await expect(cards(page).first()).toBeVisible();
      expect(await columns(page)).toBe(1);
      expect(await noHScroll(page)).toBe(true);
      for (const card of await cards(page).all()) {
        const title3 = await box(card.getByRole('heading', { level: 3 }));
        const status = await box(card.getByText(/^(Ativo|Suspenso|Arquivado)$/));
        expect(title3.x + title3.width <= status.x || title3.y + title3.height <= status.y).toBe(true);
      }
      if (key === 'atendimento' && name === 'celular') {
        // no celular o nome longo quebra linha dentro do card (e não empurra a situação para fora); no zoom de 200% a coluna
        // única tem cerca de 600 px e ele cabe numa linha
        const long = cards(page).filter({ hasText: 'carteira A' }).getByRole('heading', { level: 3 });
        const lineHeight = await long.evaluate((h) => parseFloat(getComputedStyle(h).lineHeight) || 20);
        expect((await box(long)).height).toBeGreaterThan(lineHeight * 1.5);
      }
      await audit(page, `${name}-${key}`);
    }
  }
});

test('temas: Nekkora Light, Nekkora Dark e Sakura Dark; axe e foco visível em cada um', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enterAdmin(page);
  for (const theme of ['light', 'dark', 'sakura-dark']) {
    await page.evaluate((t) => localStorage.setItem('nekkora.platform.tema', t), theme);
    await page.reload();
    await openWs(page, 'financeiro', 'Financeiro — Conciliação');
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-nk-theme'))).toBe(theme);
    await expect(cards(page)).toHaveCount(3);
    await audit(page, `tema-${theme}`);
    const link = cards(page).first().getByRole('link');
    await page.getByRole('link', { name: 'Ver execuções deste ambiente' }).focus();
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    const ring = await link.evaluate((el) => {
      const cs = getComputedStyle(el);
      return (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow !== '' && cs.boxShadow !== 'none');
    });
    expect(ring, `foco visível no tema ${theme}`).toBe(true);
  }
});

test('o card inteiro é clicável (não só o nome), com um só ponto de foco por card', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enterAdmin(page);
  await openWs(page, 'financeiro', 'Financeiro — Conciliação');
  const card = cards(page).filter({ hasText: 'Fechamento mensal' });
  // clique no rodapé (fora do nome) abre a automação: o link do nome cobre o card (por isso o clique é pelas coordenadas)
  const foot = await box(card.getByText(/^Atualizada em /));
  await page.mouse.click(foot.x + foot.width / 2, foot.y + foot.height / 2);
  await expect(page.getByRole('heading', { level: 1, name: 'Fechamento mensal' })).toBeVisible();
  await page.goBack();
  await expect(cards(page)).toHaveCount(3);
  // clique no canto inferior direito do card também
  const b = await box(cards(page).filter({ hasText: 'Conciliação bancária diária' }));
  await page.mouse.click(b.x + b.width - 8, b.y + b.height - 8);
  await expect(page.getByRole('heading', { level: 1, name: 'Conciliação bancária diária' })).toBeVisible();
  await page.goBack();
  await expect(cards(page)).toHaveCount(3);
  // teclado: continua um só link por card; com o foco nele, o card inteiro mostra o anel de foco
  for (const c of await cards(page).all()) await expect(c.getByRole('link')).toHaveCount(1);
  await page.getByRole('link', { name: 'Ver execuções deste ambiente' }).focus();
  await page.keyboard.press('Tab');
  await expect(cards(page).first().getByRole('link')).toBeFocused();
  const shadow = await cards(page).first().locator('article').evaluate((el) => getComputedStyle(el).boxShadow);
  expect(shadow).not.toBe('none');
  await capture(page, 'desktop-card-com-foco');
});
