import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import { DEV_ORG } from '../mock/contract';
import { stableUuid } from '../mock/product';
import { Authenticator } from '../mock/totp';
import { signIn } from './support/app';

/**
 * VERSAO-UI-001 no navegador, contra a API SIMULADA (mock/). O simulador não tem a página da versão: a versão, as
 * dependências e as autorizações são respostas montadas por rota (page.route), no formato do contrato; a automação, as
 * permissões e a sessão são as do simulador. O estado da versão vive no teste: o PATCH mantém o campo que não veio (como a
 * API real), então salvar e recarregar mostra o que ficou gravado.
 * Capturas: na pasta do teste e, se VERSAO_UI_CAPTURAS estiver definido, também nela.
 */
const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:4173';
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const AUT = stableUuid('dev:auto:backup');
const WS = stableUuid('dev:ws:operacoes');
const VER = stableUuid('versao-ui-001:versao');
const SHA = '3f'.repeat(32);
const FP = '9c'.repeat(32);
const T = '2026-12-01T13:00:00Z';
const org = (p = '') => `/o/${DEV_ORG}${p}`;

type Version = Record<string, unknown> & { status: 'DRAFT' | 'PUBLISHED'; runtime: string; arguments: string[] };

function newVersion(over: Partial<Version> = {}): Version {
  return {
    automationVersionId: VER,
    automationId: AUT,
    workspaceId: WS,
    versionNumber: 4,
    status: 'DRAFT',
    runtime: 'python3.12',
    entrypoint: 'main.py',
    arguments: [],
    artifactReference: `nekkora-artifact:${VER}`,
    artifact: {
      artifactId: VER,
      sha256: SHA,
      sizeBytes: 3_500_000,
      fingerprintRule: 'nekkora-agent/external-python-fingerprint/1',
      fingerprint: FP,
      filesCount: 12,
      manifestVersion: '1.0.0',
      framework: null,
      executionMode: null,
      declaredGenerator: 'nekkora-codegen 2.1',
      provenance: 'DECLARED',
      receivedAt: T,
      packageKind: 'EXTERNAL_PYTHON',
      packageName: 'backup-arquivos',
      packageVersion: '1.4.0',
      pythonRequirement: '>=3.11',
      dependencies: ['requests==2.32.3'],
    },
    agentPackage: { fingerprintRule: 'nekkora-agent/external-python-fingerprint/1', fingerprint: FP },
    createdAt: T,
    publishedAt: null,
    publishedByMembershipId: null,
    ...over,
  };
}

type Item = { dependency: string; origin: string };
function requirements(v: Version, declared: { revision: number; items: Item[] } | null) {
  return {
    automationId: AUT,
    automationVersionId: VER,
    versionNumber: 4,
    versionStatus: v.status,
    hasPackage: true,
    packageDependencies: ['requests==2.32.3'],
    packageFile: { status: 'ABSENT', sha256: null, lines: [], dependencies: [], resolved: true, truncated: false, notInList: [], conflicts: [] },
    declared: declared && {
      revision: declared.revision,
      source: 'COMPOSED',
      dependencies: declared.items.map((i) => i.dependency),
      contentSha256: 'c'.repeat(64),
      declaredAt: T,
      scope: 'VERSION',
      automationVersionId: VER,
      items: declared.items,
    },
    effective: { dependencies: ['requests==2.32.3', ...(declared?.items.map((i) => i.dependency) ?? [])], conflicts: [], resolved: true },
    acceptedMachines: [],
  };
}

/** Prévia como a da API: nome==versão entra; o que o pacote fixa com outra versão é conflito. */
function preview(body: { current: Item[]; text: string; mode: string; origin: string }) {
  const lines = body.text
    .split('\n')
    .map((t, i) => ({ number: i + 1, text: t.trim() }))
    .filter((l) => l.text && !l.text.startsWith('#'));
  let items = body.mode === 'REPLACE' ? [] : [...body.current];
  const out = lines.map((l) => {
    const m = /^([A-Za-z0-9._-]+)==([A-Za-z0-9.+!-]+)$/.exec(l.text);
    if (!m) return { ...l, kind: 'RANGE', dependency: null, outcome: 'INVALID', conflictsWith: null };
    const dep = `${m[1]}==${m[2]}`;
    if (m[1].toLowerCase() === 'requests') {
      return dep === 'requests==2.32.3'
        ? { ...l, kind: 'EXACT', dependency: dep, outcome: 'ALREADY_IN_PACKAGE', conflictsWith: null }
        : { ...l, kind: 'EXACT', dependency: dep, outcome: 'CONFLICT_PACKAGE', conflictsWith: 'requests==2.32.3' };
    }
    if (items.some((i) => i.dependency === dep)) return { ...l, kind: 'EXACT', dependency: dep, outcome: 'ALREADY_LISTED', conflictsWith: null };
    items = [...items, { dependency: dep, origin: body.origin }];
    return { ...l, kind: 'EXACT', dependency: dep, outcome: 'ADDED', conflictsWith: null };
  });
  return { lines: out, items, resolved: out.every((l) => !['INVALID', 'CONFLICT_PACKAGE', 'CONFLICT_LISTED'].includes(l.outcome)) };
}

/** Responde as rotas da versão; devolve o estado (versão, dependências e o que foi enviado). */
async function routes(page: Page, start: Version) {
  const state = { version: start, declared: null as { revision: number; items: Item[] } | null, patches: [] as unknown[], puts: [] as unknown[] };
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(`**/api/v1/o/${DEV_ORG}/automation-versions/${VER}`, async (route) => {
    const req = route.request();
    if (req.method() === 'PATCH') {
      const body = req.postDataJSON() as { runtime?: string; arguments?: string[] };
      state.patches.push(body);
      state.version = { ...state.version, ...(body.runtime !== undefined ? { runtime: body.runtime } : {}), ...(body.arguments !== undefined ? { arguments: body.arguments } : {}) };
    }
    return json(route, 200, state.version);
  });
  await page.route(`**/api/v1/o/${DEV_ORG}/automation-versions/${VER}/runtime-requirements/preview`, (route) => json(route, 200, preview(route.request().postDataJSON())));
  await page.route(`**/api/v1/o/${DEV_ORG}/automation-versions/${VER}/runtime-requirements`, async (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      const body = req.postDataJSON() as { items: Item[] };
      state.puts.push(body);
      state.declared = { revision: (state.declared?.revision ?? 0) + 1, items: body.items };
      return json(route, 201, requirements(state.version, state.declared)); // o contrato documenta 201 para a revisão nova
    }
    return json(route, 200, requirements(state.version, state.declared));
  });
  await page.route(`**/api/v1/o/${DEV_ORG}/workspaces/${WS}/local-run-authorizations*`, (route) => json(route, 200, { items: [], nextCursor: null }));
  return state;
}

async function enter(page: Page, extra: Record<string, unknown> = { orgRoles: ['ORG_ADMIN'] }, name = 'Admin Versão') {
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

async function goInApp(page: Page, to: string) {
  await page.evaluate((url) => {
    history.pushState({}, '', url);
    dispatchEvent(new PopStateEvent('popstate'));
  }, to);
}

async function openVersion(page: Page, edit = true) {
  await goInApp(page, org(`/versoes/${VER}`));
  await expect(page.getByRole('heading', { level: 1, name: 'Backup dos arquivos de operação — versão 4' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: 'Dependências' })).toBeVisible();
  if (edit) await expect(page.getByRole('button', { name: 'Salvar ambiente de execução' })).toBeVisible();
}

async function settle(page: Page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
}

async function capture(page: Page, name: string) {
  // o cabeçalho é fixo: rolar ao topo evita que ele apareça no meio da captura da página inteira
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
  const dir = process.env.VERSAO_UI_CAPTURAS;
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

const main = (page: Page) => page.getByRole('main');
const noHScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const advanced = (page: Page) => page.locator('details.pw-version__advanced');
const summaryOf = (page: Page) => advanced(page).locator('summary');
const argsField = (page: Page) => page.getByRole('textbox', { name: /^Argumentos de execução — opcional/ });
const runtimeField = (page: Page) => page.getByRole('textbox', { name: /^Ambiente de execução/ });
const box = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!;
/** A moldura visível do campo (.nk-control, 40 px): o <input> fica dentro dela, sem a borda. */
const frame = (l: ReturnType<Page['locator']>) => l.locator('xpath=ancestor::*[contains(concat(" ", @class, " "), " nk-control ")][1]');
const openAdvanced = async (page: Page) => {
  if (!(await advanced(page).evaluate((d) => (d as HTMLDetailsElement).open))) await summaryOf(page).click();
};

test('desktop: ordem dos blocos, sem identificadores técnicos, e o diálogo "Detalhes da versão" pelo teclado', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  await routes(page, newVersion());
  await openVersion(page);

  const tops = await Promise.all(
    [
      page.getByRole('button', { name: 'Detalhes' }),
      page.getByRole('heading', { level: 2, name: 'Python e dependências' }),
      page.getByRole('heading', { level: 2, name: 'Configurações avançadas' }),
      page.getByRole('heading', { level: 2, name: 'Pacote' }),
      page.getByRole('heading', { level: 2, name: 'Publicação' }),
    ].map(async (l) => (await l.boundingBox())!.y),
  );
  expect([...tops].sort((a, b) => a - b)).toEqual(tops);
  await expect(page.getByRole('link', { name: 'Voltar para Backup dos arquivos de operação' })).toBeVisible();
  const text = await main(page).innerText();
  expect(text).not.toContain(SHA);
  expect(text).not.toContain(FP);
  expect(text).not.toMatch(/SHA-256 dos bytes|Impressão do pacote|external-python-fingerprint/);
  await capture(page, 'pagina-rascunho');

  // teclado: Detalhes abre; Tab circula dentro; Esc fecha e devolve o foco
  const details = page.getByRole('button', { name: 'Detalhes' });
  await details.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Detalhes da versão' });
  await expect(dialog).toBeVisible();
  for (const t of ['Rascunho', 'main.py', 'Python externo (sem framework Nekkora)', '3.3 MiB', '12', 'backup-arquivos 1.4.0', '1.0.0', '>=3.11', 'nekkora-codegen 2.1 — declarado no manifesto, não verificado'])
    await expect(dialog.getByText(t, { exact: true })).toBeVisible();
  const dtext = await dialog.innerText();
  expect(dtext).not.toContain(SHA);
  expect(dtext).not.toContain(FP);
  expect(dtext).not.toContain('requests==2.32.3');
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  }
  await audit(page, 'dialogo-detalhes');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(details).toBeFocused();
});

test('argumentos: recolhidos com a contagem, abertos pelo teclado; salvar e recarregar; o ambiente salvo não apaga os argumentos', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  const state = await routes(page, newVersion());
  await openVersion(page);
  await expect(summaryOf(page)).toContainText('Nenhum argumento configurado');
  expect(await advanced(page).evaluate((d) => (d as HTMLDetailsElement).open)).toBe(false);

  await summaryOf(page).focus();
  await page.keyboard.press('Enter');
  await expect(argsField(page)).toBeVisible();
  await argsField(page).fill('--mes\n2026-11');
  await page.getByRole('button', { name: 'Salvar argumentos' }).click();
  await expect(page.getByText('Argumentos salvos. O ambiente de execução não mudou.')).toBeVisible();
  expect(state.patches).toEqual([{ arguments: ['--mes', '2026-11'] }]);
  await capture(page, 'argumentos-expandidos');

  await page.reload();
  await openVersion(page);
  await expect(summaryOf(page)).toContainText('2 argumentos configurados');
  expect(await advanced(page).evaluate((d) => (d as HTMLDetailsElement).open)).toBe(false);
  await capture(page, 'argumentos-recolhidos-com-contagem');

  await runtimeField(page).fill('python3.11');
  await page.getByRole('button', { name: 'Salvar ambiente de execução' }).click();
  await expect(page.getByText('Ambiente de execução salvo. Os argumentos não mudaram.')).toBeVisible();
  expect(state.patches.at(-1)).toEqual({ runtime: 'python3.11' });
  expect(state.version.arguments).toEqual(['--mes', '2026-11']);
  await page.reload();
  await openVersion(page);
  await expect(runtimeField(page)).toHaveValue('python3.11');
  await expect(summaryOf(page)).toContainText('2 argumentos configurados');

  // erro de validação: a seção abre e o erro fica acessível
  await summaryOf(page).click();
  await argsField(page).fill(Array.from({ length: 21 }, (_, i) => `--a${i}`).join('\n'));
  await summaryOf(page).click();
  await summaryOf(page).click();
  await page.getByRole('button', { name: 'Salvar argumentos' }).click();
  await expect(argsField(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(argsField(page)).toBeFocused();
  await expect(page.getByText('Até 20 argumentos, cada um com até 200 caracteres.')).toBeVisible();
  expect(state.patches).toHaveLength(2);
});

test('dependências: linha de inclusão alinhada (também com erro), conflito, importação e salvar sem tocar no comando', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  const state = await routes(page, newVersion({ arguments: ['--x'] }));
  await openVersion(page);
  const form = page.getByRole('form', { name: 'Incluir biblioteca' });
  const lib = form.getByRole('textbox', { name: /^Biblioteca/ });
  const ver = form.getByRole('textbox', { name: /^Versão/ });
  const add = form.getByRole('button', { name: 'Incluir biblioteca' });
  const aligned = async () => {
    const [a, b, c] = [await box(frame(lib)), await box(frame(ver)), await box(add)];
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(c.y - a.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(c.height - a.height)).toBeLessThanOrEqual(1);
    expect(b.x - (a.x + a.width)).toBeGreaterThanOrEqual(12);
    expect(c.x - (b.x + b.width)).toBeGreaterThanOrEqual(12);
    const f = await box(form);
    return { lib: a.y - f.y, button: c.y - f.y }; // em relação ao formulário (o clique pode rolar a página)
  };
  const before = await aligned();
  await capture(page, 'inclusao-manual');

  // validação: a mensagem fica abaixo do campo, sem mover nem cobrir o botão
  await add.click();
  await expect(form.getByText('Informe a biblioteca e a versão exata.')).toBeVisible();
  const after = await aligned();
  expect(after).toEqual(before);
  const msg = await box(form.getByText('Informe a biblioteca e a versão exata.'));
  expect(msg.y).toBeGreaterThanOrEqual((await box(ver)).y + (await box(ver)).height);
  await capture(page, 'inclusao-manual-erro');

  // conflito com a do pacote
  await lib.fill('requests');
  await ver.fill('2.31.0');
  await add.click();
  await expect(form.getByText('O pacote fixa requests==2.32.3: para mudar, gere um pacote novo')).toBeVisible();
  // inclusão aceita
  await lib.fill('pandas');
  await ver.fill('2.2.3');
  await add.click();
  await expect(page.getByRole('region', { name: 'Bibliotecas desta versão' }).getByText('pandas')).toBeVisible();
  // importação com prévia
  await page.locator('input[type=file][accept=".txt,text/plain"]').setInputFiles({ name: 'requirements.txt', mimeType: 'text/plain', buffer: Buffer.from('openpyxl==3.1.5\n') });
  const imp = page.getByRole('dialog', { name: 'Importar requirements.txt' });
  await expect(imp).toBeVisible();
  await imp.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByRole('region', { name: 'Bibliotecas desta versão' }).getByText('openpyxl')).toBeVisible();
  await page.getByRole('button', { name: 'Salvar dependências da versão 4' }).click();
  await expect(page.getByText(/Dependências da versão 4 salvas \(revisão 1\)/)).toBeVisible();
  expect(state.puts).toEqual([{ items: [{ dependency: 'pandas==2.2.3', origin: 'MANUAL' }, { dependency: 'openpyxl==3.1.5', origin: 'IMPORT' }] }]);
  expect(state.patches).toEqual([]);
  expect(state.version.arguments).toEqual(['--x']);
});

test('celular (375 px) e zoom de 200% (640 × 400): sem rolagem horizontal, controles empilhados, cabeçalho sem sobreposição', async ({ page }) => {
  await enter(page);
  await routes(page, newVersion({ arguments: ['--x'] }));
  for (const [name, size] of [
    ['celular-375', { width: 375, height: 800 }],
    ['zoom-200', { width: 640, height: 400 }],
  ] as const) {
    await page.setViewportSize(size);
    await openVersion(page);
    expect(await noHScroll(page), name).toBe(true);
    const form = page.getByRole('form', { name: 'Incluir biblioteca' });
    const ver = await box(form.getByRole('textbox', { name: /^Versão/ }));
    const lib = await box(form.getByRole('textbox', { name: /^Biblioteca/ }));
    const add = await box(form.getByRole('button', { name: 'Incluir biblioteca' }));
    expect(ver.y, `${name}: Versão abaixo de Biblioteca`).toBeGreaterThan(lib.y + lib.height);
    expect(add.y, `${name}: botão abaixo dos campos`).toBeGreaterThan(ver.y + ver.height);
    const title = await box(page.getByRole('heading', { level: 1 }));
    const det = await box(page.getByRole('button', { name: 'Detalhes' }));
    const overlap = !(det.y >= title.y + title.height || title.y >= det.y + det.height || det.x >= title.x + title.width || title.x >= det.x + det.width);
    expect(overlap, `${name}: título e Detalhes`).toBe(false);
    await openAdvanced(page);
    await expect(argsField(page)).toBeVisible();
    expect(await noHScroll(page), `${name} com avançadas abertas`).toBe(true);
    await capture(page, name);
    await page.getByRole('button', { name: 'Detalhes' }).click();
    await expect(page.getByRole('dialog', { name: 'Detalhes da versão' })).toBeVisible();
    expect(await noHScroll(page), `${name} com o diálogo`).toBe(true);
    await capture(page, `${name}-dialogo`);
    await page.keyboard.press('Escape');
  }
});

test('temas: Nekkora Light, Nekkora Dark e Sakura Dark; axe com as avançadas abertas e foco visível no resumo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  await routes(page, newVersion({ arguments: ['--x'] }));
  for (const theme of ['light', 'dark', 'sakura-dark']) {
    await page.evaluate((t) => localStorage.setItem('nekkora.platform.tema', t), theme);
    await page.reload();
    await openVersion(page);
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-nk-theme'))).toBe(theme);
    await summaryOf(page).focus();
    const ring = await summaryOf(page).evaluate((el) => {
      const cs = getComputedStyle(el);
      return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
    });
    expect(ring, `foco visível no resumo, tema ${theme}`).toBe(true);
    await page.keyboard.press('Enter');
    await expect(argsField(page)).toBeVisible();
    await audit(page, `tema-${theme}`);
  }
});

test('perfil só de consulta e versão publicada: sem edição, valores à vista, publicação e execução nos lugares de sempre', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page, { workspaceRoles: [['operacoes', ['VIEWER']]] }, 'Leitora Versão');
  const state = await routes(page, newVersion({ arguments: ['--mes', '2026-11'] }));
  await openVersion(page, false);
  await expect(page.getByText('Só quem gerencia esta automação pode alterar as dependências.')).toBeVisible();
  await expect(runtimeField(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Salvar ambiente|Salvar argumentos|Publicar versão|Enviar pacote/ })).toHaveCount(0);
  await expect(summaryOf(page)).toContainText('2 argumentos configurados');
  await summaryOf(page).click();
  await expect(page.getByRole('list', { name: 'Argumentos de execução desta versão' }).getByRole('listitem')).toHaveText(['--mes', '2026-11']);
  await audit(page, 'somente-consulta');
  expect(state.patches).toEqual([]);

  // a mesma versão publicada: imutável, autorizações e execução continuam depois dos blocos
  state.version = newVersion({ status: 'PUBLISHED', publishedAt: T, publishedByMembershipId: VER, arguments: ['--x'] });
  await page.reload();
  await openVersion(page, false);
  await expect(page.getByText('Versão publicada: não muda mais.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Autorizações de execução local' })).toBeVisible();
  const text = await main(page).innerText();
  expect(text).not.toContain(SHA);
  expect(text).not.toContain(FP);
  await capture(page, 'publicada-consulta');
});
