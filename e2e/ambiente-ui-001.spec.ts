import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEV_ORG } from '../mock/contract';
import { stableUuid } from '../mock/product';
import { Authenticator } from '../mock/totp';
import { signIn } from './support/app';

/**
 * AMBIENTE-UI-001 no navegador, contra a API SIMULADA (mock/): página do ambiente de trabalho simplificada.
 * Ordem (cabeçalho com Detalhes/Criar automação/Atualizar, aviso de ativação, "Automações" com "Ver execuções deste
 * ambiente", lista), diálogo "Detalhes do ambiente" pelo teclado, atalho de Licenças conforme a permissão, nenhuma leitura
 * das autorizações, e a disposição em desktop, celular e zoom de 200% (sem rolagem horizontal nem sobreposição), com axe.
 * Capturas: na pasta do teste e, se AMBIENTE_UI_CAPTURAS estiver definido, também nela.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:4173';
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const ws = (k: string) => stableUuid(`dev:ws:${k}`);
const org = (p = '') => `/o/${DEV_ORG}${p}`;

interface RoleAccount {
  org: string;
  userId: string;
  email: string;
  totpSecret: string;
}

async function account(body: Record<string, unknown>): Promise<RoleAccount> {
  const res = await fetch(`${BASE}/__mock/accounts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ org: DEV_ORG, mfa: true, ...body }) });
  if (!res.ok) throw new Error(`controle do mock falhou: accounts (${res.status})`);
  return (await res.json()) as RoleAccount;
}

async function enter(page: Page, acc: RoleAccount, name: string) {
  await signIn(page, { org: acc.org, userId: acc.userId, email: acc.email });
  await expect(page).toHaveURL(`/o/${acc.org}/mfa`);
  await page.getByLabel(/Código de autenticação/).fill(await new Authenticator(acc.totpSecret).next());
  await expect(page.getByRole('heading', { name: `Olá, ${name}` })).toBeVisible();
}

/** Navegação dentro do app (sem recarregar): o BrowserRouter escuta o popstate. */
async function goInApp(page: Page, to: string) {
  await page.evaluate((url) => {
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  }, to);
}

function recordRequests(page: Page) {
  const urls: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/')) urls.push(new URL(r.url()).pathname + new URL(r.url()).search);
  });
  return urls;
}

async function capture(page: Page, name: string) {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
  const dir = process.env.AMBIENTE_UI_CAPTURAS;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
  }
}

async function audit(page: Page, name: string) {
  // o contraste é medido com a tela parada (a abertura do diálogo tem animação de opacidade)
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

const box = async (l: Locator) => (await l.boundingBox())!;
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const el = (page: Page) => ({
  back: page.getByRole('link', { name: 'Voltar para ambientes de trabalho' }),
  notice: page.getByText('Ative suas automações para liberar a execução e o monitoramento.'),
  title: page.getByRole('heading', { level: 1 }),
  details: page.getByRole('button', { name: 'Detalhes', exact: true }),
  create: page.getByRole('button', { name: 'Criar automação' }),
  refresh: page.getByRole('button', { name: 'Atualizar', exact: true }),
  section: page.getByRole('heading', { level: 2, name: 'Automações' }),
  executions: page.getByRole('link', { name: 'Ver execuções deste ambiente' }),
  list: page.getByRole('list', { name: 'Automações do ambiente de trabalho' }),
  dialog: page.getByRole('dialog', { name: 'Detalhes do ambiente' }),
});

/** Sem rolagem horizontal da página e sem sobreposição entre os botões do cabeçalho e entre o título e o botão das execuções. */
async function layoutOk(page: Page) {
  const e = el(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const buttons = [await box(e.details), await box(e.create), await box(e.refresh)];
  for (let i = 0; i < buttons.length; i++) for (let j = i + 1; j < buttons.length; j++) expect(overlaps(buttons[i], buttons[j])).toBe(false);
  expect(overlaps(await box(e.section), await box(e.executions))).toBe(false);
  expect(overlaps(await box(e.title), buttons[0])).toBe(false);
}

async function openFinanceiro(page: Page) {
  await goInApp(page, org(`/workspaces/${ws('financeiro')}`));
  await expect(page.getByRole('heading', { level: 1, name: 'Financeiro — Conciliação' })).toBeVisible();
  await expect(el(page).list.getByRole('listitem')).toHaveCount(3);
}

test('ORG_ADMIN em desktop: ordem, sem leituras das autorizações, diálogo pelo teclado, execuções, Atualizar e Criar automação; axe', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const urls = recordRequests(page);
  await enter(page, await account({ orgRoles: ['ORG_ADMIN'], displayName: 'Admin Ambiente' }), 'Admin Ambiente');
  await openFinanceiro(page);
  const e = el(page);

  // ordem aprovada (de cima para baixo) e título com o botão das execuções na mesma linha
  const ys = [];
  for (const l of [e.back, e.title, e.notice, e.section, e.list]) ys.push((await box(l)).y);
  // o aviso vem abaixo dos botões do cabeçalho
  const btn = await box(e.refresh);
  expect((await box(e.notice)).y).toBeGreaterThan(btn.y + btn.height);
  expect([...ys].sort((a, b) => a - b)).toEqual(ys);
  const [s, x] = [await box(e.section), await box(e.executions)];
  expect(Math.abs(s.y + s.height / 2 - (x.y + x.height / 2))).toBeLessThan(12);
  expect(x.x).toBeGreaterThan(s.x + s.width);
  const [d, c, r] = [await box(e.details), await box(e.create), await box(e.refresh)];
  expect(d.x < c.x && c.x < r.x).toBe(true);
  await expect(page.getByRole('link', { name: 'Abrir Licenças e automações' })).toHaveAttribute('href', org('/administracao/licencas'));
  // nada do bloco removido
  await expect(page.getByText(/Autorizações de execução local|Nenhuma autorização de execução local/)).toHaveCount(0);
  await expect(page.getByText('Conciliação bancária e relatórios de fechamento.')).toHaveCount(0);
  await layoutOk(page);
  await audit(page, 'desktop-pagina');
  expect(urls.filter((u) => /local-run-authorizations|\/workers$|\/agents$/.test(u.split('?')[0]))).toEqual([]);

  // diálogo pelo teclado: Enter abre, o foco fica contido no Tab, Esc fecha e o foco volta a "Detalhes"
  await e.details.focus();
  await page.keyboard.press('Enter');
  await expect(e.dialog).toBeVisible();
  for (const term of ['Estado', 'Cliente', 'Descrição', 'Criado em', 'Atualizado em']) await expect(e.dialog.getByText(term, { exact: true })).toBeVisible();
  await expect(e.dialog.getByText('Conciliação bancária e relatórios de fechamento.')).toBeVisible();
  await expect(e.dialog.getByText('Sem cliente')).toHaveCount(0);
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    expect(await e.dialog.evaluate((dlg) => dlg.contains(document.activeElement))).toBe(true);
  }
  await audit(page, 'desktop-dialogo');
  await page.keyboard.press('Escape');
  await expect(e.dialog).toBeHidden();
  await expect(e.details).toBeFocused();

  // Atualizar relê o ambiente e as automações
  const reads = () => urls.filter((u) => u.startsWith(`/api/v1/o/${DEV_ORG}/workspaces/${ws('financeiro')}`)).length;
  const before = reads();
  await e.refresh.click();
  await expect.poll(reads).toBeGreaterThanOrEqual(before + 2);

  // execuções filtradas por este ambiente
  await e.executions.click();
  await expect(page).toHaveURL(new RegExp(`/execucoes\\?aba=historico&workspace=${ws('financeiro')}(&|$)`));
  await expect(page.getByRole('tab', { name: 'Histórico' })).toHaveAttribute('aria-selected', 'true');
  await page.goBack();
  await expect(el(page).list.getByRole('listitem')).toHaveCount(3);

  // Criar automação abre a página de criação
  await el(page).create.click();
  await expect(page).toHaveURL(new RegExp(`/workspaces/${ws('financeiro')}/nova-automacao$`));
});

test('celular (375 px) e zoom de 200% (1280 × 800 a 200% = 640 × 400): sem rolagem horizontal nem sobreposição; diálogo utilizável', async ({ page }) => {
  await enter(page, await account({ orgRoles: ['ORG_ADMIN'], displayName: 'Admin Ambiente' }), 'Admin Ambiente');
  for (const [name, size] of [
    ['celular', { width: 375, height: 812 }],
    ['zoom-200', { width: 640, height: 400 }],
  ] as const) {
    await page.setViewportSize(size);
    await openFinanceiro(page);
    const e = el(page);
    await expect(e.notice).toBeVisible();
    await layoutOk(page);
    await audit(page, `${name}-pagina`);
    await e.details.click();
    await expect(e.dialog).toBeVisible();
    const dlg = await box(e.dialog);
    expect(dlg.x).toBeGreaterThanOrEqual(0);
    expect(dlg.x + dlg.width).toBeLessThanOrEqual(size.width + 1);
    await expect(e.dialog.getByText('Conciliação bancária e relatórios de fechamento.')).toBeVisible();
    await audit(page, `${name}-dialogo`);
    await e.dialog.getByRole('button', { name: 'Fechar' }).click();
    await expect(e.dialog).toBeHidden();
    await expect(e.details).toBeFocused();
  }
});

test('OPERATOR: o aviso sem o link de Licenças (que não pode abrir) e sem "Criar automação"', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page, await account({ workspaceRoles: [['operacoes', ['OPERATOR']]], displayName: 'Operador Ambiente' }), 'Operador Ambiente');
  await goInApp(page, org(`/workspaces/${ws('operacoes')}`));
  await expect(page.getByRole('heading', { level: 1, name: 'Operações' })).toBeVisible();
  const e = el(page);
  await expect(e.notice).toBeVisible();
  await expect(page.getByRole('link', { name: 'Abrir Licenças e automações' })).toHaveCount(0);
  await expect(e.create).toHaveCount(0);
  await expect(e.details).toBeVisible();
  await expect(e.executions).toHaveAttribute('href', org(`/execucoes?aba=historico&workspace=${ws('operacoes')}`));
  await audit(page, 'operador-pagina');
});

test('ambiente sem automações: o estado vazio de sempre, com o título e as execuções no lugar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page, await account({ orgRoles: ['ORG_ADMIN'], displayName: 'Admin Ambiente' }), 'Admin Ambiente');
  await goInApp(page, org(`/workspaces/${ws('vazio')}`));
  await expect(page.getByRole('heading', { level: 1, name: 'Sandbox da equipe' })).toBeVisible();
  await expect(page.getByText('Nenhuma automação neste ambiente de trabalho.')).toBeVisible();
  await expect(el(page).section).toBeVisible();
  await expect(el(page).executions).toBeVisible();
  await audit(page, 'vazio-pagina');
});
