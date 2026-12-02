/**
 * CATALOGO-SALDO-001 (E1) — PREPARO do laboratório DESCARTÁVEL frontlab-cs001 para o roteiro real do Catálogo e das Demandas.
 * Tudo pela tela, como uma pessoa faria: a administradora se cadastra, cria a organização e o ambiente "Financeiro", e convida
 * uma pessoa WORKSPACE_ADMIN e uma OPERATOR desse ambiente (cada uma se cadastra e aceita o convite pela caixa do laboratório).
 * As ofertas NÃO são criadas aqui: são publicadas pelo procedimento do migrador (ops/catalogo/catalogo.sh), à parte.
 * Grava as pessoas em ~/.nekkora/front-lab/<lab>/pessoas-catalogo.json (fora dos repositórios).
 *
 *   FRONT_LAB_ID=frontlab-cs001 FRONT_PORTA=5203 npx playwright test -c playwright.real.config.ts catalogo-saldo-001-e1-preparo
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { confirmStepUp, LAB, signUpAndEnroll, waitToken, type Person } from './support/lab';

const GUARDADO = join(homedir(), '.nekkora', 'front-lab', LAB, 'pessoas-catalogo.json');
const TAG = Date.now().toString(36);

test.use({ actionTimeout: 20_000, navigationTimeout: 45_000 });

const guardar = (x: Person) => ({ email: x.email, password: x.password, name: x.name, secret: (x.auth as unknown as { secret: string }).secret });

/** Como os outros preparos: espera a rede e, se a tela pedir, tenta de novo (limitador R7 da sessão). */
async function go(page: Page, url: string) {
  await page.waitForTimeout(2_000);
  await page.goto(url);
  for (let i = 0; i < 4; i++) {
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
    const retry = page.getByRole('button', { name: 'Tentar novamente' });
    if ((await retry.count()) === 0) return;
    await page.waitForTimeout(20_000);
    await retry.first().click().catch(() => undefined);
  }
}

/** R7 (60 por sessão, repõe 2/s): antes de cada confirmação reforçada, espera a reposição (como os outros preparos). */
async function confirmar(page: Page, person: Person, label: string) {
  await page.waitForTimeout(5_000);
  await confirmStepUp(page, person, label);
}

async function convidar(admin: Page, ana: Person, browser: Browser, org: string, ws: string, papel: 'WORKSPACE_ADMIN' | 'OPERATOR', jornada: string) {
  const page = await (await browser.newContext()).newPage();
  const p = await signUpAndEnroll(page, jornada);
  await go(admin, `/o/${org}/administracao/pessoas`);
  await admin.getByLabel(/^E-mail da pessoa/).fill(p.email);
  await admin.getByLabel(/^Perfil \(opcional\)/).selectOption(papel);
  await admin.getByLabel(/^Ambiente de trabalho do perfil/).selectOption(ws);
  await admin.getByRole('button', { name: 'Convidar' }).click();
  await confirmar(admin, ana, 'Enviar convite');
  await expect(admin.getByText('Convite enviado. A pessoa recebe o link por e-mail.')).toBeVisible();
  const token = await waitToken('ORG_INVITATION', p.email);
  await page.goto('about:blank');
  await page.goto(`/o/${org}/convite#token=${token}`);
  await page.getByRole('button', { name: 'Aceitar convite' }).click();
  await confirmar(page, p, 'Aceitar');
  await expect(page.getByRole('heading', { name: 'Convite aceito' })).toBeVisible();
  await page.context().close();
  return p;
}

test('CATALOGO-SALDO-001 E1: preparo do laboratório', async ({ browser }) => {
  test.setTimeout(900_000);
  expect(existsSync(GUARDADO), `o cenário já foi preparado (${GUARDADO}); não repita`).toBe(false);
  const admin = await (await browser.newContext()).newPage();
  const ana = await signUpAndEnroll(admin, 'cs-adm');

  const orgNome = `Oficina Catálogo ${TAG}`;
  await admin.goto('/organizacoes/nova');
  await admin.getByLabel(/^Nome da organização/).fill(orgNome);
  await admin.getByRole('button', { name: 'Continuar' }).click();
  await confirmar(admin, ana, 'Criar organização');
  await admin.getByRole('listitem').filter({ hasText: orgNome }).getByRole('button', { name: `Entrar em ${orgNome}` }).click();
  await expect(admin).toHaveURL(/\/o\/[0-9a-f-]{36}$/);
  const org = /\/o\/([0-9a-f-]{36})/.exec(admin.url())![1];

  const wsNome = `Financeiro ${TAG}`;
  await go(admin, `/o/${org}/workspaces`);
  await admin.getByRole('button', { name: 'Criar ambiente de trabalho' }).click();
  await admin.getByRole('alertdialog').getByLabel(/^Nome/).fill(wsNome);
  await admin.getByRole('alertdialog').getByRole('button', { name: 'Criar ambiente de trabalho' }).click();
  await expect(admin).toHaveURL(new RegExp(`/o/${org}/workspaces/[0-9a-f-]{36}$`));
  const ws = /workspaces\/([0-9a-f-]{36})/.exec(admin.url())![1];

  const wsAdmin = await convidar(admin, ana, browser, org, ws, 'WORKSPACE_ADMIN', 'cs-wsadm');
  const operador = await convidar(admin, ana, browser, org, ws, 'OPERATOR', 'cs-oper');

  mkdirSync(dirname(GUARDADO), { recursive: true });
  writeFileSync(GUARDADO, JSON.stringify({ organizacao: org, organizacaoNome: orgNome, workspace: ws, workspaceNome: wsNome, admin: guardar(ana),
    wsAdmin: guardar(wsAdmin), operador: guardar(operador) }, null, 2), { mode: 0o600 });
  console.log(`preparo: ${orgNome} (${org}), ambiente ${wsNome} (${ws})`);
});
