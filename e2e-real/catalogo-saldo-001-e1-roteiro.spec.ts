/**
 * CATALOGO-SALDO-001 (E1) — ROTEIRO REAL do Catálogo e das Demandas (laboratório DESCARTÁVEL frontlab-cs001; API desta missão com
 * a 079–081 e LAB_CATALOGO=true SÓ nele; Web desta branch). AINDA NÃO EXECUTADO: só confere tipos até rodar no laboratório.
 *
 * Pressupõe o preparo do laboratório: as ofertas publicadas pelo procedimento do migrador (ops/catalogo/catalogo.sh: "Nekkora
 * Monitor", contratação; "Nekkora AI Piloto", sob orçamento) e as três pessoas gravadas em
 * ~/.nekkora/front-lab/<lab>/pessoas-catalogo.json (formato {@link G}): a administradora da organização, uma pessoa
 * WORKSPACE_ADMIN do ambiente `workspace` e uma OPERATOR do mesmo ambiente, todas com o segundo fator.
 *
 *   FRONT_LAB_ID=frontlab-cs001 FRONT_PORTA=<porta> npx playwright test -c playwright.real.config.ts catalogo-saldo-001-e1-roteiro
 *
 * 1. ORG_ADMIN: Catálogo com o Monitor SEM botão de contratar (só a indicação) e o AI Piloto com "Solicitar orçamento".
 * 2. WORKSPACE_ADMIN: solicita um orçamento no SEU ambiente; vê a demanda "Recebida"; cancela; vê "Cancelada".
 * 3. OPERATOR: vê o Catálogo, mas não "Solicitar orçamento" nem "Demandas".
 * Em nenhum passo aparece pagamento, saldo, cobrança ou contrato.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { Authenticator } from '../mock/totp';
import { LAB, signInWithTotp, type Person } from './support/lab';

type Pessoa = { email: string; password: string; name: string; secret: string };
type G = { organizacao: string; organizacaoNome: string; workspace: string; workspaceNome: string; admin: Pessoa; wsAdmin: Pessoa; operador: Pessoa };
const GUARDADO = join(homedir(), '.nekkora', 'front-lab', LAB, 'pessoas-catalogo.json');
const g = JSON.parse(readFileSync(GUARDADO, 'utf8')) as G;
const pessoa = (p: Pessoa): Person => ({ email: p.email, password: p.password, name: p.name, auth: new Authenticator(p.secret), recoveryCodes: [] });
const RODADA = new Date().toISOString().slice(11, 19).replace(':', 'h').replace(':', 'm');

async function entrar(browser: Browser, p: Pessoa): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  // repetição do roteiro logo depois de outra execução: o código do passo atual pode já ter sido usado (anti-replay); usa o seguinte
  const quem = pessoa(p);
  await quem.auth.next();
  await signInWithTotp(page, quem);
  await page.goto('/organizacoes');
  await page.getByRole('button', { name: `Entrar em ${g.organizacaoNome}` }).click();
  await expect(page).toHaveURL(new RegExp(`/o/${g.organizacao}$`));
  return page;
}

async function semFinanceiro(page: Page) {
  await expect(page.locator('main')).not.toContainText(/pagamento|saldo|pagar/i); // "cobrança" aparece legitimamente em "não gera cobrança"
  await expect(page.getByRole('button', { name: /contratar/i })).toHaveCount(0);
}

test.describe.configure({ mode: 'serial' });

test('1. ORG_ADMIN: Monitor sem botão de contratar; AI Piloto com "Solicitar orçamento"', async ({ browser }) => {
  const page = await entrar(browser, g.admin);
  await page.getByRole('link', { name: 'Catálogo' }).click();
  const monitor = page.getByRole('article', { name: 'Nekkora Monitor' });
  await expect(monitor).toContainText('Contratação ainda não disponível pela Platform');
  await monitor.getByRole('link', { name: /Ver detalhes/ }).click();
  await expect(page.getByText('Contratação ainda não disponível pela Platform. Fale com a Nekkora pelo atendimento.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Solicitar orçamento' })).toHaveCount(0);
  await semFinanceiro(page);
  await page.getByRole('link', { name: 'Voltar ao catálogo' }).click();
  await page.getByRole('article', { name: 'Nekkora AI Piloto' }).getByRole('link', { name: /Ver detalhes/ }).click();
  await expect(page.getByRole('button', { name: 'Solicitar orçamento' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Demandas', exact: true })).toBeVisible();
});

test('2. WORKSPACE_ADMIN: solicita no seu ambiente, vê "Recebida" e cancela', async ({ browser }) => {
  const page = await entrar(browser, g.wsAdmin);
  await page.getByRole('link', { name: 'Catálogo' }).click();
  await page.getByRole('article', { name: 'Nekkora AI Piloto' }).getByRole('link', { name: /Ver detalhes/ }).click();
  await page.getByRole('button', { name: 'Solicitar orçamento' }).click();
  const d = page.getByRole('alertdialog');
  await expect(d.getByText('A solicitação é gratuita e não gera cobrança, contrato nem licença.')).toBeVisible();
  // só o ambiente que a pessoa administra
  await expect(d.getByLabel('Ambiente de trabalho').locator('option', { hasText: g.workspaceNome })).toHaveCount(1);
  await d.getByLabel('Ambiente de trabalho').selectOption({ label: g.workspaceNome });
  const titulo = `Conciliação ${RODADA}`;
  await d.getByLabel(/^Título/).fill(titulo);
  await d.getByLabel(/^Descreva a necessidade/).fill('Automatizar a conciliação das notas fiscais recebidas por e-mail.');
  await d.getByRole('button', { name: 'Enviar solicitação' }).click();
  await expect(page.getByRole('heading', { name: titulo })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('main')).toContainText('Recebida');
  await semFinanceiro(page);
  await page.getByRole('button', { name: 'Cancelar solicitação' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar solicitação' }).click();
  await expect(page.getByText('Solicitação cancelada.')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('main')).toContainText('Cancelada');
  await page.getByRole('link', { name: 'Demandas', exact: true }).click();
  await page.getByLabel('Situação').selectOption('todas');
  await expect(page.getByRole('link', { name: `Abrir a demanda ${titulo}` })).toBeVisible();
});

test('3. OPERATOR: vê o Catálogo, mas não solicita nem vê "Demandas"', async ({ browser }) => {
  const page = await entrar(browser, g.operador);
  await page.getByRole('link', { name: 'Catálogo' }).click();
  await page.getByRole('article', { name: 'Nekkora AI Piloto' }).getByRole('link', { name: /Ver detalhes/ }).click();
  await expect(page.getByText(/feita por quem administra a organização ou um ambiente de trabalho/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Solicitar orçamento' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Demandas', exact: true })).toHaveCount(0);
  await semFinanceiro(page);
});
