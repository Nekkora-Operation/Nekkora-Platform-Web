import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { DEV_ORG } from '../mock/contract';
import { Authenticator } from '../mock/totp';
import { signIn } from './support/app';
import product from '../product.json' with { type: 'json' };

/**
 * MINHA-CONTA-UI-001 no navegador, contra a API SIMULADA (mock/): Minha conta sem "Sobre esta versão". Confere que a seção
 * não existe, que os outros blocos continuam, que a versão do produto segue no rodapé do menu lateral e que o fim da
 * página não ficou com espaço sobrando. Capturas: na pasta do teste e, se MINHA_CONTA_CAPTURAS estiver definido, também nela.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:4173';
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

async function enter(page: Page) {
  const name = 'Conta Sem Versão';
  const res = await fetch(`${BASE}/__mock/accounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ org: DEV_ORG, mfa: true, displayName: name, orgRoles: ['ORG_ADMIN'] }),
  });
  if (!res.ok) throw new Error(`controle do mock falhou: accounts (${res.status})`);
  const acc = (await res.json()) as { org: string; userId: string; email: string; totpSecret: string };
  await signIn(page, { org: acc.org, userId: acc.userId, email: acc.email });
  await expect(page).toHaveURL(`/o/${acc.org}/mfa`);
  await page.getByLabel(/Código de autenticação/).fill(await new Authenticator(acc.totpSecret).next());
  await expect(page.getByRole('heading', { name: `Olá, ${name}` })).toBeVisible();
}

async function openAccount(page: Page) {
  await page.evaluate((url) => {
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  }, `/o/${DEV_ORG}/conta`);
  await expect(page.getByRole('heading', { level: 1, name: 'Minha conta' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Aparência' })).toBeVisible();
}

async function capture(page: Page, name: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
  const dir = process.env.MINHA_CONTA_CAPTURAS;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
  }
}

/** Espaço entre o último bloco e o fim do conteúdo da página (o que sobraria se a seção removida deixasse um vão). */
const trailing = (page: Page) =>
  page.getByRole('heading', { level: 1, name: 'Minha conta' }).evaluate((h1) => {
    const stack = h1.parentElement!;
    const last = stack.lastElementChild!.getBoundingClientRect();
    const box = stack.getBoundingClientRect();
    const gaps: number[] = [];
    const kids = [...stack.children].map((c) => c.getBoundingClientRect());
    for (let i = 1; i < kids.length; i++) gaps.push(Math.round(kids[i].top - kids[i - 1].bottom));
    return { after: Math.round(box.bottom - last.bottom), blocks: kids.length, gaps, empty: [...stack.children].filter((c) => c.getBoundingClientRect().height === 0).length };
  });

for (const [name, size] of [
  ['desktop', { width: 1280, height: 800 }],
  ['celular-375', { width: 375, height: 800 }],
] as const) {
  test(`${name}: Minha conta sem "Sobre esta versão", demais blocos intactos e a versão no menu lateral`, async ({ page }) => {
    await page.setViewportSize(size);
    await enter(page);
    await openAccount(page);
    const main = page.getByRole('main');

    await expect(page.getByText('Sobre esta versão')).toHaveCount(0);
    for (const t of ['Platform Web', 'Platform API', 'Nekkora-lib', 'Esta é uma versão candidata']) await expect(main.getByText(t)).toHaveCount(0);
    await expect(main.getByRole('heading', { name: 'Dados da conta' })).toBeVisible();
    await expect(main.getByRole('link', { name: 'Segurança da conta (senha e autenticação)' })).toBeVisible();

    // sem vão: título, Dados da conta e Aparência; nenhum bloco vazio; o último bloco encosta no fim e os espaços são iguais
    const t = await trailing(page);
    expect(t.blocks).toBe(3);
    expect(t.empty).toBe(0);
    expect(t.after).toBe(0);
    expect(new Set(t.gaps.slice(1)).size).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // a versão do produto continua no menu lateral: no desktop, o trilho recolhido mostra a forma curta e, expandido, o
    // rodapé completo; no celular, o rodapé completo ao abrir o menu
    if (name === 'desktop') {
      const rail = page.locator('.pw-shell__rail-version');
      await expect(rail).toBeVisible();
      await expect(rail).toContainText(`v${product.version}`);
      const r = (await rail.boundingBox())!;
      await page.mouse.move(r.x + r.width / 2, r.y - 40); // passar pelo trilho expande o menu
    } else await page.getByRole('button', { name: /Abrir menu|Menu/ }).first().click();
    const footer = page.locator('.pw-shell__product');
    await expect(footer).toBeVisible();
    await expect(footer).toContainText(product.version);
    await capture(page, `menu-lateral-versao-${name}`);
    if (name === 'celular-375') await page.keyboard.press('Escape');
    await page.mouse.move(size.width - 10, size.height - 10);

    // o menu recolhe com animação: medir o contraste só depois que ela termina
    await expect(page.locator('.pw-shell__product')).toBeHidden();
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await page.addScriptTag({ content: axeSource });
    const violations = await page.evaluate(async () => {
      // @ts-expect-error axe injetado acima
      const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] });
      return r.violations.map((v: { id: string; nodes: { target: string[] }[] }) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(', ')}`);
    });
    expect(violations).toEqual([]);
    await capture(page, `minha-conta-${name}`);
  });
}
