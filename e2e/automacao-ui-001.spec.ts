import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import { DEV_ORG } from '../mock/contract';
import { stableUuid } from '../mock/product';
import { Authenticator } from '../mock/totp';
import { signIn } from './support/app';

/**
 * AUTOMACAO-UI-001 no navegador, contra a API SIMULADA (mock/): página da automação com resumo de execuções e o diálogo
 * "Detalhes da automação". O simulador só tem execuções da Platform; as situações que só existem nas outras origens
 * (terminou sem erro sinalizado, resultado não confirmado, pendência de atenção) e os estados de falha são respostas
 * montadas por rota (page.route), no formato do contrato.
 * Capturas: na pasta do teste e, se AUTOMACAO_UI_CAPTURAS estiver definido, também nela.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:4173';
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const auto = (k: string) => stableUuid(`dev:auto:${k}`);
const org = (p = '') => `/o/${DEV_ORG}${p}`;
const SUMMARY = '**/execution-summary?*';

async function enter(page: Page, extra: Record<string, unknown> = { orgRoles: ['ORG_ADMIN'] }, name = 'Admin Automação') {
  const res = await fetch(`${BASE}/__mock/accounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ org: DEV_ORG, mfa: true, displayName: name, ...extra }),
  });
  if (!res.ok) throw new Error(`controle do mock falhou: accounts (${res.status})`);
  const acc = (await res.json()) as { org: string; userId: string; email: string; totpSecret: string };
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

async function settle(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
}

async function capture(page: Page, name: string) {
  await settle(page);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
  const dir = process.env.AUTOMACAO_UI_CAPTURAS;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
  }
}

async function audit(page: Page, name: string) {
  await settle(page);
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async () => {
    // @ts-expect-error axe injetado acima
    const r = await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] });
    return r.violations.map((v: { id: string; nodes: { target: string[] }[] }) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  });
  expect(violations, `axe em ${name}`).toEqual([]);
  await capture(page, name);
}

async function openAutomation(page: Page, k: string, name: string) {
  await goInApp(page, org(`/automacoes/${auto(k)}`));
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Versões da automação' })).toBeVisible();
}

const summary = (page: Page) => page.getByRole('region', { name: 'Resumo de execuções' });
const metricValue = async (page: Page, label: string) =>
  (await summary(page).getByRole('heading', { level: 3, name: label }).locator('xpath=following-sibling::*[1]').innerText()).trim();
const noHScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** Resposta montada no formato do contrato (getAutomationExecutionSummary). */
function body(automationId: string, over: Record<string, unknown> = {}) {
  const to = new Date();
  return {
    automationId,
    from: new Date(to.getTime() - 7 * 86_400_000).toISOString(),
    to: to.toISOString(),
    period: { total: 9, succeeded: 4, noErrorSignaled: 2, failed: 1, unconfirmed: 1, cancelled: 0, notStarted: 1, inProgress: 0 },
    inProgressNow: { total: 2, running: 1, waiting: 1 },
    lastExecution: {
      kind: 'local_agent',
      id: stableUuid('e2e:run'),
      outcome: 'unconfirmed',
      attention: true,
      requestedAt: new Date(to.getTime() - 3_600_000).toISOString(),
      automationVersionId: null,
      versionNumber: null,
    },
    ...over,
  };
}
const fulfill = (route: Route, status: number, json: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(json) });

test('desktop: ordem dos blocos, indicadores como a API os entrega, última execução e atalho para o histórico', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const urls: string[] = [];
  page.on('request', (r) => r.url().includes('/api/v1/') && urls.push(new URL(r.url()).pathname));
  await enter(page);
  const answered = page.waitForResponse((r) => r.url().includes(`/automations/${auto('backup')}/execution-summary`) && r.status() === 200);
  await openAutomation(page, 'backup', 'Backup dos arquivos de operação');
  const data = (await (await answered).json()) as { period: Record<string, number>; inProgressNow: Record<string, number>; lastExecution: { id: string } };

  // ordem: cabeçalho (com os três botões), resumo, versões
  const order = [
    page.getByRole('link', { name: /^Voltar para/ }),
    page.getByRole('heading', { level: 1 }),
    page.getByRole('button', { name: 'Detalhes' }),
    page.getByRole('link', { name: 'Ver execuções desta automação' }),
    page.getByRole('button', { name: 'Atualizar' }),
    page.getByRole('heading', { level: 2, name: 'Resumo de execuções' }),
    page.getByRole('heading', { level: 2, name: 'Versões' }),
  ];
  const tops: number[] = [];
  for (const l of order) tops.push((await l.boundingBox())!.y);
  for (let i = 5; i < tops.length; i++) expect(tops[i]).toBeGreaterThan(tops[i - 1]);
  const header = await page.getByRole('heading', { level: 1 }).boundingBox();
  expect(tops[4]).toBeLessThan(header!.y + header!.height + 40);

  // os números da tela são os da API (o simulador conta todas as execuções do período, não uma página)
  expect(await metricValue(page, 'Execuções no período')).toBe(data.period.total.toLocaleString('pt-BR'));
  expect(data.period.total).toBeGreaterThan(0);
  expect(await metricValue(page, 'Concluídas com sucesso confirmado')).toBe(String(data.period.succeeded));
  expect(await metricValue(page, 'Execuções com falha sinalizada')).toBe(String(data.period.failed));
  expect(await metricValue(page, 'Em andamento agora')).toBe(String(data.inProgressNow.total));
  await expect(summary(page).getByText(/Últimos 7 dias: de/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dependências Python' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Monitoramento/ })).toHaveCount(0);
  expect(urls.filter((u) => /runtime-requirements|local-run-authorizations|\/workers$|\/agents$/.test(u))).toEqual([]);
  await audit(page, 'desktop-pagina');

  // a última execução abre o detalhe dela
  await summary(page).getByRole('link', { name: 'Abrir os detalhes da execução' }).click();
  await expect(page).toHaveURL(new RegExp(`/execucoes/${data.lastExecution.id}$`));
  await page.goBack();
  await expect(page.getByRole('heading', { level: 2, name: 'Resumo de execuções' })).toBeVisible();

  // o atalho abre o Histórico filtrado por esta automação
  await page.getByRole('link', { name: 'Ver execuções desta automação' }).click();
  await expect(page).toHaveURL(new RegExp(`aba=historico.*automacao=${auto('backup')}`));
  await expect(page.getByRole('tab', { name: 'Histórico' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Somente a automação Backup dos arquivos de operação.')).toBeVisible();
});

test('diálogo "Detalhes da automação": conteúdo, links, copiar o identificador, Esc e foco de volta', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  await page.setViewportSize({ width: 1280, height: 800 });
  // o simulador não tem as autorizações de execução local: uma de monitoramento, vigente, montada no formato do contrato
  await page.route('**/local-run-authorizations', (r) =>
    fulfill(r, 200, {
      items: [
        {
          authorizationId: stableUuid('e2e:auth'),
          workspaceId: stableUuid('dev:ws:financeiro'),
          workerId: stableUuid('e2e:worker'),
          automationId: auto('conciliacao'),
          automationVersionId: null,
          packageFingerprint: null,
          packageFingerprintRule: null,
          sourceKind: 'EXTERNAL_MONITORED',
          grantedAt: new Date(Date.now() - 86_400_000).toISOString(),
          validUntil: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          revokedAt: null,
        },
      ],
    }),
  );
  await page.route('**/workers', (r) => fulfill(r, 200, { items: [] }));
  await enter(page);
  await openAutomation(page, 'conciliacao', 'Conciliação bancária diária');
  const button = page.getByRole('button', { name: 'Detalhes' });
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Detalhes da automação' });
  await expect(dialog).toBeVisible();
  for (const term of ['Estado', 'Descrição', 'Ambiente de trabalho', 'Última versão publicada', 'Criada em', 'Atualizada em']) {
    await expect(dialog.getByText(term, { exact: true })).toBeVisible();
  }
  await expect(dialog.getByRole('link', { name: 'Financeiro — Conciliação' })).toHaveAttribute('href', org(`/workspaces/${stableUuid('dev:ws:financeiro')}`));
  await expect(dialog.getByRole('link', { name: 'versão 3' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Monitoramento externo' })).toBeVisible();
  await expect(dialog.getByText(auto('conciliacao'))).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Abrir Licenças e automações' })).toBeVisible();
  const auths = dialog.getByRole('list', { name: 'Autorizações de monitoramento' });
  await expect(auths.getByText('Vigente')).toBeVisible();
  await expect(auths.getByRole('button', { name: /^Revogar o monitoramento na máquina/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Copiar identificador' }).click();
  await expect(dialog.getByText('Identificador copiado.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(auto('conciliacao'));
  await audit(page, 'desktop-dialogo-detalhes');
  // foco contido: Tab não sai do diálogo
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();
  // Revogar: fecha os detalhes e abre a confirmação reforçada (um diálogo por vez); cancelar devolve o foco a "Detalhes"
  await button.click();
  await dialog.getByRole('button', { name: /^Revogar o monitoramento na máquina/ }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Revogar esta autorização?' });
  await expect(confirm).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await capture(page, 'desktop-revogar-monitoramento');
  await confirm.getByRole('button', { name: 'Cancelar' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('estados: sem histórico, nada no período, situações que não são sucesso nem falha, erro com nova tentativa e recusa', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);

  // sem histórico (dado do simulador: automação sem versão publicada nem execução)
  await openAutomation(page, 'rascunho', 'Exportação para auditoria (rascunho)');
  await expect(summary(page).getByText('Esta automação ainda não possui execuções')).toBeVisible();
  await expect(summary(page).getByRole('heading', { level: 3, name: 'Execuções no período' })).toHaveCount(0);
  await capture(page, 'estado-sem-historico');

  // nada nos últimos 7 dias, com histórico: diz isso e mantém a última execução
  await page.route(SUMMARY, (r) =>
    fulfill(r, 200, body(auto('fechamento'), { period: { total: 0, succeeded: 0, noErrorSignaled: 0, failed: 0, unconfirmed: 0, cancelled: 0, notStarted: 0, inProgress: 0 }, inProgressNow: { total: 0, running: 0, waiting: 0 } })),
  );
  await openAutomation(page, 'fechamento', 'Fechamento mensal');
  await expect(summary(page).getByText('Nenhuma execução pedida nos últimos 7 dias.')).toBeVisible();
  await expect(summary(page).getByRole('heading', { level: 3, name: 'Última execução' })).toBeVisible();
  await capture(page, 'estado-sem-execucoes-no-periodo');
  await page.unroute(SUMMARY);

  // situações das outras origens: "sem erro sinalizado" e "não confirmado" ficam fora de sucesso e de falha; atenção
  await page.route(SUMMARY, (r) => fulfill(r, 200, body(auto('limpeza'))));
  await openAutomation(page, 'limpeza', 'Limpeza de temporários');
  expect(await metricValue(page, 'Concluídas com sucesso confirmado')).toBe('4');
  expect(await metricValue(page, 'Execuções com falha sinalizada')).toBe('1');
  await expect(summary(page).getByText(/2 terminaram sem erro sinalizado · 1 com resultado não confirmado · 1 não iniciada/)).toBeVisible();
  await expect(summary(page).getByText('1 executando · 1 aguardando o início. Em qualquer período.')).toBeVisible();
  await expect(summary(page).getByText('Resultado não confirmado', { exact: true })).toBeVisible();
  await expect(summary(page).getByText('Requer atenção')).toBeVisible();
  await audit(page, 'estado-situacoes-sem-sucesso-nem-falha');
  await page.unroute(SUMMARY);

  // falha na consulta: aviso sem números; as versões continuam; tentar de novo recupera
  let n = 0;
  await page.route(SUMMARY, (r) => (n++ === 0 ? fulfill(r, 500, { error: 'internal_error' }) : r.fallback()));
  await openAutomation(page, 'notas', 'Importação de notas fiscais');
  await expect(summary(page).getByText('Não foi possível carregar o resumo de execuções.')).toBeVisible();
  await expect(summary(page).getByRole('heading', { level: 3 })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Nova versão' })).toBeVisible();
  await capture(page, 'estado-erro');
  await summary(page).getByRole('button', { name: 'Tentar novamente' }).click();
  await expect(summary(page).getByRole('heading', { level: 3, name: 'Execuções no período' })).toBeVisible();
  await page.unroute(SUMMARY);

  // recusa (403): a seção some, sem erro nem números
  await page.route(SUMMARY, (r) => fulfill(r, 403, { error: 'forbidden' }));
  await openAutomation(page, 'pesquisa', 'Envio da pesquisa de satisfação');
  await expect(summary(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 2, name: 'Versões' })).toBeVisible();
});

test('outro ambiente sem permissão: a automação não abre e o resumo não é consultado', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const summaries: string[] = [];
  page.on('request', (r) => r.url().includes('/execution-summary') && summaries.push(r.url()));
  await enter(page, { workspaceRoles: [['atendimento', ['VIEWER']]] }, 'Leitora Atendimento');
  await goInApp(page, org(`/automacoes/${auto('backup')}`));
  await expect(page.getByText('Automação não encontrada.')).toBeVisible();
  // a do próprio ambiente abre, com o resumo
  await openAutomation(page, 'pesquisa', 'Envio da pesquisa de satisfação');
  await expect(summary(page).getByRole('heading', { level: 3, name: 'Execuções no período' })).toBeVisible();
  expect(summaries.filter((u) => u.includes(auto('backup')))).toEqual([]);
});

test('celular (375 px) e zoom de 200% (640 × 400): indicadores em uma coluna, cabeçalho sem sobreposição, nome longo legível', async ({ page }) => {
  await enter(page);
  for (const [name, size] of [
    ['celular', { width: 375, height: 812 }],
    ['zoom-200', { width: 640, height: 400 }],
  ] as const) {
    await page.setViewportSize(size);
    await openAutomation(page, 'cobranca-a', 'Ação de cobrança automática para clientes em atraso — carteira A');
    await expect(summary(page)).toBeVisible();
    expect(await noHScroll(page), `${name}: sem rolagem horizontal`).toBe(true);
    // os três botões do cabeçalho não se sobrepõem entre si nem ao título
    const boxes = [];
    for (const l of [
      page.getByRole('heading', { level: 1 }),
      page.getByRole('button', { name: 'Detalhes' }),
      page.getByRole('link', { name: 'Ver execuções desta automação' }),
      page.getByRole('button', { name: 'Atualizar' }),
    ])
      boxes.push((await l.boundingBox())!);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap, `${name}: elementos ${i} e ${j} do cabeçalho sobrepostos`).toBe(false);
      }
    // o título longo cabe na largura (quebra linha, não é cortado)
    const h1 = boxes[0];
    expect(h1.x + h1.width).toBeLessThanOrEqual(size.width);
    await capture(page, `${name}-pagina`);
    await page.getByRole('button', { name: 'Detalhes' }).click();
    const dialog = page.getByRole('dialog', { name: 'Detalhes da automação' });
    await expect(dialog).toBeVisible();
    expect(await noHScroll(page), `${name}: diálogo sem rolagem horizontal`).toBe(true);
    await capture(page, `${name}-dialogo`);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
});

test('indicadores reorganizam: quatro colunas no desktop largo, uma no celular', async ({ page }) => {
  await enter(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAutomation(page, 'backup', 'Backup dos arquivos de operação');
  const metrics = summary(page).getByRole('heading', { level: 3 }).filter({ hasNotText: 'Última execução' });
  await expect(metrics).toHaveCount(4);
  const ys = async () => new Set(await Promise.all((await metrics.all()).map(async (m) => Math.round((await m.boundingBox())!.y))));
  expect((await ys()).size).toBe(1);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => (await ys()).size).toBe(4);
});

test('temas: Nekkora Light, Nekkora Dark e Sakura Dark; axe e foco visível nos botões do cabeçalho', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  for (const theme of ['light', 'dark', 'sakura-dark']) {
    await page.evaluate((t) => localStorage.setItem('nekkora.platform.tema', t), theme);
    await page.reload();
    await openAutomation(page, 'backup', 'Backup dos arquivos de operação');
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-nk-theme'))).toBe(theme);
    await expect(summary(page).getByRole('heading', { level: 3, name: 'Execuções no período' })).toBeVisible();
    await audit(page, `tema-${theme}`);
    // teclado: Detalhes → Ver execuções → Atualizar, com foco visível
    await page.getByRole('button', { name: 'Detalhes' }).focus();
    await page.keyboard.press('Tab');
    const link = page.getByRole('link', { name: 'Ver execuções desta automação' });
    await expect(link).toBeFocused();
    const ring = await link.evaluate((el) => {
      const cs = getComputedStyle(el);
      return (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow !== '' && cs.boxShadow !== 'none');
    });
    expect(ring, `foco visível no tema ${theme}`).toBe(true);
    await page.getByRole('button', { name: 'Detalhes' }).click();
    await expect(page.getByRole('dialog', { name: 'Detalhes da automação' })).toBeVisible();
    await audit(page, `tema-${theme}-dialogo`);
    await page.keyboard.press('Escape');
  }
});
