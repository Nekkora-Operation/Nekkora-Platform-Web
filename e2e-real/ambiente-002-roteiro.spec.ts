import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { join } from 'node:path';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
// @ts-expect-error módulo .mjs da ferramenta do laboratório (sem tipos)
import { compose } from '../tools/lab/lab.mjs';
import { Authenticator } from '../mock/totp';
import { activateAutomation, confirmStepUp, LAB, newVersionWithPackage, saveVersionDependencies, signInWithTotp, type Person } from './support/lab';
import { abrirExe, acessos, comando, controle, derrubarExe, EVID, EXTRAS, fecharExe, GUARDADO, LABDIR, log, pidAtual, sql, vivo } from './support/ambiente';

/**
 * VALIDADO NO LABORATÓRIO REAL em 30/11/2026 (frontlab-amb002, Client empacotado bbd07ad, PyPI público): preparo retomado
 * da etapa 4 e cenários A–E passaram, um por vez. Robôs: support/ambiente-002-robos.py.
 *
 * AMBIENTE-PYTHON-002 — VALIDAÇÃO DE PONTA A PONTA no laboratório descartável frontlab-amb002: a Web desta branch servida de
 * produção (vite preview, 5199), a API real (000afeb, migration 077, chave do ambiente por execução ligada SÓ neste
 * laboratório), a CÓPIA DE LABORATÓRIO do Client empacotado (bbd07ad; condutor por dentro do processo; o aplicativo é o
 * ClientMain real) e o PyPI PÚBLICO (nenhum índice local, nenhuma configuração de índice). Cenário montado por
 * ambiente-002-preparo. Evidências em ../lab/evidencias.
 *
 *   FRONT_LAB_ID=frontlab-amb002 FRONT_PORTA=5199 AMB_LAB_DIR=../lab CENARIO=<principal|falhas|preparado|limpeza|poda> \
 *     npx playwright test -c playwright.real.config.ts ambiente-002-roteiro
 */
type Guardada = { email: string; password: string; name: string; secret: string };
const G = JSON.parse(readFileSync(GUARDADO, 'utf8')) as {
  ana: Guardada;
  oficina: string;
  oficinaName: string;
  workspaceId: string;
  agente: string;
  maquina: string;
  automacoes: Record<string, { automation: string; version: string }>;
};
const ana: Person = { email: G.ana.email, password: G.ana.password, name: G.ana.name, auth: new Authenticator(G.ana.secret), recoveryCodes: [] };
// AMB_SEGUNDA=1: a segunda máquina do laboratório (ambiente-001-segunda-maquina), para os cenários depois da queda do 6
const SEGUNDA = process.env.AMB_SEGUNDA === '1';
const M = SEGUNDA ? 'PC do laboratorio 2' : 'PC do laboratorio';
if (SEGUNDA) G.agente = (G as unknown as { agente2: string }).agente2;
const ARQ = 'roteiro.txt';
const STATES = ['QUEUED', 'OFFERED', 'RECEIVED', 'PREPARING', 'STARTING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'REFUSED', 'EXPIRED', 'ENDED_UNKNOWN'];

async function settle(page: Page) {
  for (let i = 0; i < 4; i++) {
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    const retry = page.getByRole('button', { name: 'Tentar novamente' });
    if ((await retry.count()) === 0) return;
    await page.waitForTimeout(20_000);
    await retry.first().click().catch(() => undefined);
    await page.waitForTimeout(1_500);
  }
}
async function go(page: Page, url: string) {
  await page.waitForTimeout(3_000);
  await page.goto(url);
  await settle(page);
}
/** R7 não é afrouxado: antes de cada confirmação reforçada, espera a reposição do balde. */
async function confirmar(page: Page, label: string) {
  await page.waitForTimeout(31_000);
  await confirmStepUp(page, ana, label);
}
const shot = async (target: Page | Locator, name: string) => {
  await target.screenshot({ path: join(EVID, `${name}.png`), ...('goto' in target ? { fullPage: true } : {}) });
};

let page: Page;
async function entrar(browser: Browser) {
  page = await (await browser.newContext()).newPage();
  await signInWithTotp(page, ana);
  await page.getByRole('button', { name: `Entrar em ${G.oficinaName}` }).click();
  await expect(page).toHaveURL(/\/o\/[0-9a-f-]{36}$/);
  await settle(page);
}

const versao = (nome: string) => `/o/${G.oficina}/versoes/${G.automacoes[nome].version}`;
const secao = () => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Execução remota', exact: true }) });
const linha = () => secao().getByRole('row').filter({ hasText: M });

/** O Python desta automação nesta máquina: a INSTALAÇÃO 3.12 do computador (D6), pela tela. */
async function escolherPython() {
  const escolher = linha().getByRole('button', { name: `Escolher o Python de ${M}` });
  if ((await escolher.count()) === 0) return;
  await escolher.click();
  const d = page.getByRole('alertdialog');
  const seletor = d.getByLabel('Python da máquina');
  await expect(seletor).toBeVisible({ timeout: 60_000 });
  const opcao = (await seletor.locator('option').allInnerTexts()).find((o) => /Python 3\.12\.\d+ · instalação/.test(o));
  expect(opcao, 'a instalação 3.12 foi informada pela máquina').toBeTruthy();
  await seletor.selectOption({ label: opcao! });
  await confirmar(page, 'Escolher este Python');
  await settle(page);
}

/** "Ambiente por execução…" → "Gerar a lista completa nesta máquina" → espera a resposta da máquina (a tela se atualiza). */
async function gerarLista(nome: string, evid: string): Promise<{ d: Locator; texto: string; ok: boolean }> {
  await go(page, versao(nome));
  await expect(secao()).toBeVisible({ timeout: 60_000 });
  await escolherPython();
  const abrir = linha().getByRole('button', { name: `Ambiente por execução em ${M}` });
  for (let i = 0; i < 8 && (await abrir.count()) === 0; i++) {
    await page.waitForTimeout(15_000);
    await page.reload();
    await settle(page);
  }
  await abrir.click();
  const d = page.getByRole('alertdialog');
  await expect(d.getByText(/Python base:/)).toBeVisible({ timeout: 30_000 });
  const antes = acessos().length;
  await d.getByRole('button', { name: 'Gerar a lista completa nesta máquina' }).click();
  await expect(d.getByText('Pedido enviado: aguardando a máquina responder. Esta tela se atualiza sozinha.')).toBeVisible({ timeout: 30_000 });
  await shot(d, `${evid}-1-pedido`);
  // AMBIENTE-PYTHON-002: a tela mostra o resumo; a lista completa com hashes fica em "Detalhes técnicos" (recolhida)
  const lista = d.getByText(/^Resumo: \d+ bibliotecas? declaradas? e \d+ indiretas?\./);
  // os títulos acompanham a causa (AMBIENTE-PYTHON-002): versão inexistente não é "incompatível"
  const falha = d.getByText(
    /^(Versão não encontrada|Incompatível com esta máquina|Dependências em conflito|PyPI público inacessível|pip indisponível neste Python|Tempo esgotado ao gerar a lista|Lista não gerada)$|não respondeu dentro do prazo/,
  );
  await expect(lista.or(falha).first()).toBeVisible({ timeout: 600_000 });
  await shot(d, `${evid}-2-resposta`);
  const texto = await d.innerText();
  log(ARQ, `${evid}: indice local`, { pedidos_durante_a_resolucao: acessos().slice(antes).map((l) => l.split(' ').slice(2).join(' ')) });
  const ok = await lista.isVisible();
  if (ok) {
    await d.getByText('Detalhes técnicos: lista completa com hashes').click();
    await expect(d.getByRole('region', { name: 'Lista completa dos pacotes' })).toBeVisible();
    await shot(d, `${evid}-2b-detalhes-tecnicos`);
  }
  return { d, texto: await d.innerText(), ok };
}

/** O aceite explícito (D1), com os navegadores a conferir (D5). */
async function aceitar(d: Locator, evid: string, navegadores: string[] = []) {
  for (const n of navegadores) await d.getByRole('checkbox', { name: n }).check();
  await d.getByRole('checkbox', { name: /^Autorizo instalar estes \d+ pacotes/ }).check();
  await shot(d, `${evid}-3-aceite`);
  await confirmar(page, 'Autorizar o ambiente por execução');
  await settle(page);
  await expect(page.getByText(/Ambiente por execução aceito\./).first()).toBeVisible({ timeout: 30_000 });
}

/** O botão "Solicitar execução" da máquina, esperando a presença dizer que ela está livre (60 s), como a pessoa faria. */
async function botaoSolicitar(): Promise<Locator> {
  const botao = linha().getByRole('button', { name: `Solicitar execução em ${M}` }).first();
  for (let i = 0; i < 12 && (await botao.count()) === 0; i++) {
    await page.waitForTimeout(15_000);
    await page.reload();
    await settle(page);
  }
  return botao;
}

/** "Solicitar execução" com o ambiente escolhido; devolve o id da solicitação. */
async function solicitar(nome: string, modo: 'MANAGED' | 'PREPARED'): Promise<string> {
  await go(page, versao(nome));
  await expect(secao()).toBeVisible({ timeout: 60_000 });
  const antes = sql(`SELECT count(*) FROM remote_executions WHERE automation_version_id = '${G.automacoes[nome].version}'`);
  // logo depois de uma execução a máquina ainda se diz ocupada até a presença seguinte (60 s): espera, como a pessoa faria
  const botao = linha().getByRole('button', { name: `Solicitar execução em ${M}` }).first();
  for (let i = 0; i < 12 && (await botao.count()) === 0; i++) {
    await page.waitForTimeout(15_000);
    await page.reload();
    await settle(page);
  }
  await botao.click();
  const d = page.getByRole('alertdialog');
  // versão ainda não autorizada para a máquina: o aceite da versão vem na mesma confirmação
  const ack = d.getByRole('checkbox', { name: /^Aceito executar a / });
  if ((await ack.count()) > 0) await ack.check();
  if (modo === 'MANAGED') await d.getByRole('radio', { name: /Ambiente por execução \(aceito\)/ }).check();
  else if ((await d.getByRole('radio', { name: /Python preparado/ }).count()) > 0) await expect(d.getByRole('radio', { name: /Python preparado/ })).toBeChecked();
  await confirmar(page, 'Solicitar execução');
  await settle(page);
  await expect.poll(() => sql(`SELECT count(*) FROM remote_executions WHERE automation_version_id = '${G.automacoes[nome].version}'`), { timeout: 30_000 }).not.toBe(antes);
  return sql(`SELECT remote_execution_id FROM remote_executions WHERE automation_version_id = '${G.automacoes[nome].version}' ORDER BY requested_at DESC LIMIT 1`);
}

/** Aceite vigente da versão NESTA máquina; se não houver, gera a lista e aceita (como a pessoa faria). */
async function garantirAceite(nome: string, evid: string) {
  const n = sql(`SELECT count(*) FROM managed_environment_authorizations WHERE automation_version_id = '${G.automacoes[nome].version}' AND agent_id = '${G.agente}' AND revoked_at IS NULL`);
  if (n !== '0') return;
  const { d, texto, ok } = await gerarLista(nome, evid);
  expect(ok, texto).toBe(true);
  await aceitar(d, evid);
}

type Tentativa = { attempt: string; state: string; refusal: string; exit: string; started: string };
const tentativa = (x: string): Tentativa => {
  const [attempt, state, refusal, exit, started] = sql(
    `SELECT attempt_id, state, coalesce(refusal_reason, ''), coalesce(exit_code::text, ''), coalesce(started_at::text, '') FROM remote_attempts WHERE remote_execution_id = '${x}' ORDER BY attempt_number DESC LIMIT 1`,
  ).split('|');
  return { attempt, state: STATES[Number(state) - 1], refusal, exit, started };
};
const terminal = (s: string) => ['SUCCEEDED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'REFUSED', 'EXPIRED', 'ENDED_UNKNOWN'].includes(s);
const etapas = (attempt: string) => sql(`SELECT string_agg(stage::text || '@' || to_char(reached_at, 'HH24:MI:SS'), ',' ORDER BY reached_at) FROM remote_attempt_environment_stages WHERE attempt_id = '${attempt}'`);
const relatorio = (attempt: string) =>
  sql(`SELECT outcome || '|' || coalesce(failure_requirement, '') || '|' || coalesce(failure_phase, '') || '|' || coalesce(left(failure_summary, 300), '') || '|' || coalesce(jsonb_array_length(installed)::text, '') FROM remote_attempt_environment_reports WHERE attempt_id = '${attempt}'`);
/** O arquivo de resultado ambiente.json que a máquina enviou (do volume do laboratório, lido pelo gateway). */
function resultado(attempt: string): Record<string, any> | null {
  const sha = sql(`SELECT coalesce(max(sha256), '') FROM remote_attempt_results WHERE attempt_id = '${attempt}' AND file_name = 'ambiente.json' AND removed_at IS NULL`);
  if (!sha) return null;
  return JSON.parse(compose(LAB, ['exec', '-T', 'agent-gateway', 'cat', `/var/lib/nekkora/resultados/${G.oficina}/${sha}.zip`]) as string);
}

/** Espera a tentativa terminar, guardando o que o aplicativo viu enquanto isso (pasta do ambiente, diário, atividade). */
async function acompanhar(x: string, evid: string, limite = 900_000, durante?: (t: Tentativa, l: Record<string, any>) => Promise<void>) {
  const vistos: string[] = [];
  const ambientes = new Set<string>();
  const fim = Date.now() + limite;
  let t = tentativa(x);
  while (!terminal(t.state) && Date.now() < fim) {
    const l = await comando('estado');
    const v = `${t.state}/${l.diario.split(' ')[0] || '-'}/${l.atividade}`;
    if (vistos[vistos.length - 1] !== v) vistos.push(v);
    if (l.ambientesNasTentativas) ambientes.add(l.ambientesNasTentativas);
    if (durante) await durante(t, l);
    await page.waitForTimeout(2_000);
    t = tentativa(x);
  }
  expect(terminal(t.state), `a tentativa ${t.attempt} terminou (${t.state})`).toBe(true);
  // a entrega de registros e resultados acontece depois do desfecho; espera o aplicativo esvaziar o diário
  await expect.poll(async () => (await comando('estado')).diario, { timeout: 180_000, intervals: [3_000] }).toBe('');
  const depois = await comando('estado');
  log(ARQ, `${evid}: tentativa`, { ...t, etapas: etapas(t.attempt), relatorio: relatorio(t.attempt), sequencia_vista_no_aplicativo: vistos, ambiente_existiu_durante: [...ambientes], depois: { tentativas: depois.tentativas, ambientes: depois.ambientesNasTentativas, resultadosPendentes: depois.resultadosPendentes } });
  return { t, depois, ambientes: [...ambientes] };
}

/** A etapa "Enviando resultados" do cartão mais recente da seção, como texto (sem recarregar: o cartão se atualiza sozinho). */
async function envioNoCartao(): Promise<string> {
  const c = secao().getByRole('article').or(secao().locator('[aria-label^="Solicitação de "]')).first();
  const li = c.getByRole('list', { name: /^Etapas da tentativa/ }).getByRole('listitem').filter({ hasText: 'Enviando resultados' });
  return (await li.count()) > 0 ? (await li.first().innerText()).replace(/\s+/g, ' ').trim() : '';
}

async function cartao(evid: string) {
  await go(page, page.url());
  const c = secao().getByRole('article').or(secao().locator('[aria-label^="Solicitação de "]')).first();
  await expect(c).toBeVisible({ timeout: 30_000 });
  await shot(c, evid);
  return c.innerText();
}

test.use({ actionTimeout: 20_000, navigationTimeout: 45_000 });
const CENARIO = process.env.CENARIO ?? 'todos';
const quando = (n: string) => CENARIO === 'todos' || CENARIO.split(',').includes(n);

test.describe.serial('AMBIENTE-PYTHON-002: ponta a ponta', () => {
  test.beforeAll(async ({ browser }) => {
    // a cópia do aplicativo precisa estar aberta (aberta aqui se não estiver)
    let aberto = false;
    try {
      aberto = vivo(pidAtual());
    } catch {
      aberto = false;
    }
    if (!aberto) await abrirExe();
    await entrar(browser);
  });

  const secaoDeps = () => page.locator('section').filter({ has: page.getByRole('heading', { name: 'Dependências Python', exact: true }) });
  const tabelaDeps = async () => (await secaoDeps().getByRole('region', { name: 'Bibliotecas desta versão' }).getByRole('row').allInnerTexts()).slice(1);
  const PY = process.env.AMB_PY ?? 'C:/Users/nicol/AppData/Local/Programs/Python/Python312/python.exe';
  const foto = () => execFileSync('python', ['-I', join(LABDIR, 'foto-python.py'), PY], { encoding: 'utf8' });
  const cacheDir = join(LABDIR, 'exe-dados', 'remota', 'cache-pip');
  const cache = () => {
    let arquivos = 0;
    let bytes = 0;
    const andar = (p: string) => {
      try {
        for (const e of readdirSync(p, { withFileTypes: true })) {
          if (e.isDirectory()) andar(join(p, e.name));
          else {
            arquivos++;
            bytes += statSync(join(p, e.name)).size;
          }
        }
      } catch {
        /* ainda não existe */
      }
    };
    andar(cacheDir);
    return { arquivos, bytes };
  };
  const lockDe = (nome: string) =>
    JSON.parse(sql(`SELECT coalesce(lock::text, '[]') FROM managed_environment_resolutions WHERE automation_version_id = '${G.automacoes[nome].version}' ORDER BY requested_at DESC LIMIT 1`)) as {
      name: string;
      version: string;
      sha256: string;
      fileName: string;
    }[];
  async function conferirNoPyPI(nome: string, evid: string) {
    const publicados: Record<string, string> = {};
    for (const l of lockDe(nome)) {
      const j = (await (await fetch(`https://pypi.org/pypi/${l.name}/${l.version}/json`)).json()) as { urls: { filename: string; digests: { sha256: string } }[] };
      publicados[l.fileName] = j.urls.find((u) => u.filename === l.fileName)?.digests.sha256 ?? '';
      expect(l.sha256, `${l.fileName}: SHA-256 do lock = o publicado no PyPI`).toBe(publicados[l.fileName]);
    }
    log(ARQ, `${evid}: lock conferido com o PyPI`, { lock: lockDe(nome), publicados });
  }

  test('A. principal: conferir o requirements.txt do pacote, adotar, importar (bloqueado e cancelado), acrescentar, autorizar e executar sem tocar no Python global', async () => {
    test.skip(!quando('principal'));
    test.setTimeout(3_600_000);
    const nome = 'Robô conciliação';
    const fotoAntes = foto();
    writeFileSync(join(EVID, 'A-python-global-antes.json'), fotoAntes);

    // retomada: com a declaração já gravada por uma passada anterior (passos 1–4 validados e registrados nela), segue do 5
    const declarada = sql(`SELECT count(*) FROM automation_runtime_requirements WHERE automation_version_id = '${G.automacoes[nome].version}'`) !== '0';
    if (declarada) log(ARQ, 'A-1..4: já validados e gravados numa passada anterior; segue do passo 5', sql(`SELECT revision_number || '|' || items::text FROM automation_runtime_requirements WHERE automation_version_id = '${G.automacoes[nome].version}'`));
    else {
      // 1. a seção da versão: o arquivo do pacote foi lido; a faixa é dita por linha; a do pacote é fixa
      await go(page, versao(nome));
      await expect(secaoDeps()).toBeVisible({ timeout: 60_000 });
      await expect(secaoDeps().getByText('Encontramos requirements.txt na raiz do pacote: 2 bibliotecas com versão exata.')).toBeVisible();
      await expect(secaoDeps().getByText(/Linha 4:/)).toContainText('Faixa de versões');
      expect(await tabelaDeps()).toEqual([expect.stringMatching(/python-dateutil\s+2\.9\.0\.post0\s+Pacote \(fixa\)/)]);
      await shot(secaoDeps(), 'A-1-secao-lida-do-pacote');

      // 2. adota o que o arquivo traz e a lista não tem (tzdata), pela prévia
      await secaoDeps().getByRole('button', { name: 'Adicionar à lista' }).click();
      const adotar = page.getByRole('dialog', { name: 'Adicionar do requirements.txt do pacote' });
      await expect(adotar.getByText('Entra na lista')).toBeVisible({ timeout: 30_000 });
      await shot(adotar, 'A-2-adotar-previa');
      await adotar.getByRole('button', { name: 'Confirmar' }).click();
      await expect(secaoDeps().getByText('Alterações não salvas')).toBeVisible();

      // 3. importa um arquivo com uma linha inválida: a prévia diz a linha e o motivo, bloqueia, e cancelar não muda nada
      const arquivo = join(LABDIR, 'arquivos', 'requirements-com-faixa.txt');
      mkdirSync(join(LABDIR, 'arquivos'), { recursive: true });
      writeFileSync(arquivo, 'idna==3.10\nrequests>=2\n');
      const antesImportar = await tabelaDeps();
      await secaoDeps().locator('input[type="file"]').setInputFiles(arquivo);
      const importar = page.getByRole('dialog', { name: 'Importar requirements-com-faixa.txt' });
      await expect(importar.getByText('A importação não pode ser confirmada')).toBeVisible({ timeout: 30_000 });
      await expect(importar.getByText(/Faixa de versões/)).toBeVisible();
      await expect(importar.getByRole('button', { name: 'Confirmar' })).toBeDisabled();
      await shot(importar, 'A-3-importar-bloqueado');
      await importar.getByRole('button', { name: 'Cancelar' }).click();
      expect(await tabelaDeps(), 'cancelar não muda a lista').toEqual(antesImportar);

      // 4. acrescenta uma biblioteca a mão e salva a versão
      await secaoDeps().getByLabel('Biblioteca', { exact: true }).fill('idna');
      await secaoDeps().getByLabel('Versão', { exact: true }).fill('3.10');
      await secaoDeps().getByRole('button', { name: 'Incluir biblioteca' }).click();
      await expect.poll(async () => (await tabelaDeps()).length, { timeout: 30_000 }).toBe(3);
      const tabela = await tabelaDeps();
      log(ARQ, 'A-4: lista antes de salvar', tabela);
      expect(tabela.join('\n')).toMatch(/tzdata\s+2025\.2\s+Arquivo do pacote/);
      expect(tabela.join('\n')).toMatch(/idna\s+3\.10\s+Edição manual/);
      await shot(secaoDeps(), 'A-4-lista-antes-de-salvar');
      await secaoDeps().getByRole('button', { name: /^Salvar dependências da versão/ }).click();
      await expect(secaoDeps().getByText(/salvas \(revisão \d+\)\. Valem só para esta versão\./)).toBeVisible({ timeout: 30_000 });
      const decl = sql(
        `SELECT revision_number || '|' || source || '|' || coalesce(automation_version_id::text, '') || '|' || items::text FROM automation_runtime_requirements WHERE automation_id = '${G.automacoes[nome].automation}' ORDER BY revision_number DESC LIMIT 1`,
      );
      log(ARQ, 'A-4: declaração gravada', decl);
      expect(decl).toContain(`|5|${G.automacoes[nome].version}|`);
      expect(decl).toContain('"origin": "PACKAGE_FILE"');
      expect(decl).toContain('"origin": "MANUAL"');
    }

    // 5. a lista completa gerada pela máquina no PyPI público, com a indireta (six); conferida com o PyPI; aceite
    const { d, texto, ok } = await gerarLista(nome, 'A-5');
    expect(ok, texto).toBe(true);
    const linhasLock = (await d.getByRole('region', { name: 'Lista completa dos pacotes' }).getByRole('row').allInnerTexts()).join('\n');
    log(ARQ, 'A-5: lista completa', linhasLock);
    expect(linhasLock).toMatch(/six[\s\S]*Indireta/);
    expect(lockDe(nome).map((l) => l.name).sort()).toEqual(['idna', 'python-dateutil', 'six', 'tzdata']);
    await expect(d.getByText(/^Resumo: 3 bibliotecas declaradas e 1 indireta\./)).toBeVisible();
    await expect(d.getByText(/Detalhes técnicos: lista completa com hashes/)).toBeVisible();
    await conferirNoPyPI(nome, 'A-5');
    await aceitar(d, 'A-5');

    // 6. duas execuções no ambiente por execução: a segunda sai do cache; módulos de dentro do venv da tentativa
    const logs: string[] = [];
    for (const vez of [1, 2]) {
      const x = await solicitar(nome, 'MANAGED');
      const { t, depois } = await acompanhar(x, `A-6-execucao-${vez}`);
      expect(t.state).toBe('SUCCEEDED');
      expect(depois.ambientesNasTentativas, 'o ambiente temporário saiu depois da confirmação').toBe('');
      const r = resultado(t.attempt);
      log(ARQ, `A-6-execucao-${vez}: o que a automação viu`, r);
      expect(r?.ausentes).toEqual([]);
      expect(r?.modulos).toMatchObject({ 'python-dateutil': '2.9.0.post0', tzdata: '2025.2', idna: '3.10' });
      for (const m of ['dateutil', 'six', 'tzdata', 'idna']) expect(String(r?.arquivos?.[m]), `${m} veio do ambiente da tentativa`).toContain(t.attempt);
      expect(String(r?.base_prefix)).toMatch(/Python312/i);
      const preparo = sql(`SELECT coalesce(preparation_log, '') FROM remote_attempt_environment_reports WHERE attempt_id = '${t.attempt}'`);
      logs.push(preparo.split(/\r?\n/).filter((l) => /Downloading|Using cached|Successfully installed/i.test(l)).join('\n'));
      log(ARQ, `A-6-execucao-${vez}: preparo`, logs[logs.length - 1]);
      log(ARQ, `A-6-execucao-${vez}: cartão na Web`, await cartao(`A-6-execucao-${vez}-web`));
    }
    expect(logs[1], 'a segunda execução usa o cache').toMatch(/Using cached/);
    expect(logs[1]).not.toMatch(/Downloading/);

    // 7. o Python global continua exatamente igual (pacotes, arquivos, tamanhos e datas)
    const fotoDepois = foto();
    writeFileSync(join(EVID, 'A-python-global-depois.json'), fotoDepois);
    expect(fotoDepois, 'Python global inalterado').toBe(fotoAntes);
  });

  test('B. falhas explicadas sem iniciar a automação: versão inexistente e sem wheel compatível', async () => {
    test.skip(!quando('falhas'));
    test.setTimeout(1_800_000);
    for (const [nome, evid, esperado, titulo, outro] of [
      ['Robô versão inexistente', 'B-versao', /o projeto ou a versão pedida não existe no PyPI público[\s\S]*99\.0\.0/, 'Versão não encontrada', 'Incompatível com esta máquina'],
      ['Robô sem wheel', 'B-wheel', /uvloop==0\.21\.0[\s\S]*(wheel|compil)/i, 'Incompatível com esta máquina', 'Versão não encontrada'],
    ] as const) {
      const declaradaAntes = sql(`SELECT dependencies::text FROM automation_runtime_requirements WHERE automation_id = '${G.automacoes[nome].automation}' ORDER BY revision_number DESC LIMIT 1`);
      const antes = sql(`SELECT count(*) FROM remote_executions WHERE automation_version_id = '${G.automacoes[nome].version}'`);
      const { d, texto, ok } = await gerarLista(nome, evid);
      expect(ok, 'a lista não sai').toBe(false);
      log(ARQ, `${evid}: tela`, texto);
      log(ARQ, `${evid}: resposta da máquina`, sql(`SELECT outcome || '|' || coalesce(failure_requirement, '') || '|' || coalesce(failure_phase, '') || '|' || coalesce(failure_summary, '') FROM managed_environment_resolutions WHERE automation_version_id = '${G.automacoes[nome].version}' ORDER BY requested_at DESC LIMIT 1`));
      expect(texto).toMatch(esperado);
      // o título acompanha a causa
      await expect(d.getByText(titulo, { exact: true })).toBeVisible();
      await expect(d.getByText(outro, { exact: true })).toHaveCount(0);
      log(ARQ, `${evid}: título`, titulo);
      if (evid === 'B-versao') {
        // as versões do índice: as MAIS RECENTES, pela ordem das versões, e só como informação
        const versoes = /Versões mais recentes no índice, só para informação \(a versão declarada não é trocada\): (.+?) e outras mais antigas\./.exec(texto);
        expect(versoes, texto).not.toBeNull();
        log(ARQ, 'B-versao: versões mostradas', versoes![1]);
        expect(versoes![1]).toMatch(/^2\.\d+/);
        expect(versoes![1]).not.toMatch(/(^|, )1\.\d/);
      }
      expect(sql(`SELECT dependencies::text FROM automation_runtime_requirements WHERE automation_id = '${G.automacoes[nome].automation}' ORDER BY revision_number DESC LIMIT 1`), 'a versão declarada não foi trocada').toBe(declaradaAntes);
      expect(texto).not.toMatch(/não conseguiu acessar o PyPI/);
      expect(texto).toContain('Nada foi autorizado.');
      await expect(d.getByRole('button', { name: 'Autorizar o ambiente por execução' })).toBeDisabled();
      await d.getByRole('button', { name: 'Cancelar' }).click();
      expect(sql(`SELECT count(*) FROM remote_executions WHERE automation_version_id = '${G.automacoes[nome].version}'`), 'nenhuma execução foi criada').toBe(antes);
    }
  });

  test('C. Python preparado continua o padrão e funcionando', async () => {
    test.skip(!quando('preparado'));
    test.setTimeout(1_800_000);
    const nome = 'Robô preparado';
    await go(page, versao(nome));
    await escolherPython();
    const x = await solicitar(nome, 'PREPARED');
    const { t } = await acompanhar(x, 'C-preparado');
    expect(t.state).toBe('SUCCEEDED');
    expect(sql(`SELECT environment_mode FROM remote_executions WHERE remote_execution_id = '${x}'`)).toBe('1');
    expect(sql(`SELECT count(*) FROM remote_attempt_environments WHERE attempt_id = '${t.attempt}'`)).toBe('0');
    expect(String(resultado(t.attempt)?.prefix)).toMatch(/python312/i);
    // com aceite vigente, a solicitação vem com o Python preparado marcado
    await go(page, versao('Robô conciliação'));
    await (await botaoSolicitar()).click();
    const d = page.getByRole('alertdialog');
    await expect(d.getByRole('radio', { name: /^Python preparado/ })).toBeChecked();
    await shot(d, 'C-padrao-python-preparado');
    await d.getByRole('button', { name: 'Cancelar' }).click();
  });

  test('D. limpeza: com o canal fora, o venv e os resultados pendentes ficam; varredura e "Limpar cache" não tocam', async () => {
    test.skip(!quando('limpeza'));
    test.setTimeout(1_800_000);
    const nome = 'Robô conciliação';
    const canal = (acao: 'pausar' | 'retomar') => execFileSync('node', ['tools/lab/lab.mjs', LAB, 'canal-agent', acao], { encoding: 'utf8' });
    const x = await solicitar(nome, 'MANAGED');
    await expect.poll(() => tentativa(x).state, { timeout: 600_000, intervals: [2_000] }).toBe('RUNNING');
    const id8 = (tentativa(x).attempt as string).slice(0, 8);
    canal('pausar');
    let saidaAntes = '';
    try {
      await expect.poll(async () => (await comando('estado')).saidas as string, { timeout: 300_000, intervals: [3_000] }).toMatch(new RegExp(`${id8}/ex-[0-9a-f]+/ambiente\\.json=[0-9a-f]{64}`));
      await page.waitForTimeout(20_000);
      const antes = await comando('estado');
      saidaAntes = antes.saidas;
      const varredura = await comando('limpeza');
      const limpar = await comando('limpar-cache');
      const depois = await comando('estado');
      log(ARQ, 'D: com o canal fora', { antes, varredura: varredura.removidas, limparCache: { habilitado: limpar.botaoEstavaHabilitado, tela: limpar.resultado }, depois });
      expect(antes.ambientesNasTentativas).toContain(tentativa(x).attempt);
      expect(depois.saidas).toBe(antes.saidas);
      expect(depois.ambientesNasTentativas).toBe(antes.ambientesNasTentativas);
      // o processo terminou na máquina, mas a Platform não sabe: o cartão não diz que o envio foi concluído
      await go(page, versao(nome));
      const duranteAQueda = await envioNoCartao();
      log(ARQ, 'D: cartão com o canal fora', duranteAQueda);
      expect(duranteAQueda).not.toMatch(/^Concluída/);
    } finally {
      canal('retomar');
    }
    // depois de reconectar: a sequência da etapa no cartão (sem recarregar), até "Concluída"
    const sequencia: { em: string; texto: string }[] = [];
    const ateConcluir = Date.now() + 300_000;
    while (Date.now() < ateConcluir) {
      const agora = await envioNoCartao();
      if (sequencia[sequencia.length - 1]?.texto !== agora) sequencia.push({ em: new Date().toISOString(), texto: agora });
      if (/^Concluída/.test(agora)) break;
      await page.waitForTimeout(700);
    }
    await shot(secao().getByRole('article').or(secao().locator('[aria-label^="Solicitação de "]')).first(), 'D-cartao-entregue');
    const ids = sql(`SELECT attempt_id FROM remote_attempts WHERE remote_execution_id = '${x}' ORDER BY attempt_number DESC LIMIT 1`);
    log(ARQ, 'D: etapa "Enviando resultados" no cartão depois de reconectar', {
      sequencia,
      banco: sql(
        `SELECT 'fim=' || coalesce(to_char(ended_at, 'HH24:MI:SS.MS'), '-') FROM remote_attempts WHERE attempt_id = '${ids}'`,
      ),
      resultados: sql(`SELECT string_agg(file_name || '@' || to_char(received_at, 'HH24:MI:SS.MS'), ',') FROM remote_attempt_results WHERE attempt_id = '${ids}'`),
    });
    expect(sequencia[sequencia.length - 1].texto, JSON.stringify(sequencia)).toMatch(/^Concluída Enviando resultados/);
    // nenhum "Concluída" antes de o envio ser confirmado: a sequência só termina nele
    expect(sequencia.filter((q) => /^Concluída/.test(q.texto)).length).toBe(1);
    const { t } = await acompanhar(x, 'D-limpeza', 600_000);
    expect(t.state).toBe('SUCCEEDED');
    const recebido = sql(`SELECT file_name || '=' || sha256 FROM remote_attempt_results WHERE attempt_id = '${t.attempt}' ORDER BY file_name`);
    expect(saidaAntes.replace(/\/ex-[0-9a-f]+\//, '/')).toBe(`${id8}/${recebido}`);
    await expect.poll(async () => (await comando('estado')).tentativas as string, { timeout: 180_000, intervals: [3_000] }).not.toContain(t.attempt);
  });

  test('F. uma nova geração da lista falha (PyPI inacessível para a máquina) e o aceite anterior continua valendo e sendo usado', async () => {
    test.skip(!quando('aceite-mantido'));
    test.setTimeout(2_400_000);
    const nome = 'Robô conciliação';
    const v = G.automacoes[nome].version;
    await garantirAceite(nome, 'F-0');
    const aceite = () =>
      sql(`SELECT authorization_id || '|' || lock_sha256 || '|' || coalesce(revoked_at::text, '') FROM managed_environment_authorizations WHERE automation_version_id = '${v}' AND agent_id = '${G.agente}' AND revoked_at IS NULL ORDER BY granted_at DESC LIMIT 1`);
    const antes = aceite();
    expect(antes, 'há um aceite vigente').not.toBe('');
    log(ARQ, 'F: aceite antes', antes);
    // a máquina perde o acesso ao índice: a CÓPIA DE LABORATÓRIO reabre com a configuração EXPLÍCITA de teste do índice apontando
    // para uma porta local sem nada escutando (127.0.0.1:49390). Nenhuma configuração da máquina ou do pip pessoal é tocada.
    const trocar = (modo: 'com-indice' | 'sem-indice') => execFileSync('python', ['-I', join(LABDIR, 'cfg-lab.py'), modo], { encoding: 'utf8' });
    expect(execFileSync('netstat', ['-ano'], { encoding: 'utf8' }).includes(':49390 '), 'nada escuta em 49390').toBe(false);
    await fecharExe(pidAtual());
    trocar('com-indice');
    try {
      await abrirExe();
      const { d, texto, ok } = await gerarLista(nome, 'F-1');
      expect(ok, 'a nova lista não sai').toBe(false);
      log(ARQ, 'F-1: tela', texto);
      log(ARQ, 'F-1: resposta da máquina', sql(`SELECT outcome || '|' || coalesce(failure_requirement, '') || '|' || coalesce(failure_phase, '') || '|' || coalesce(left(failure_summary, 300), '') FROM managed_environment_resolutions WHERE automation_version_id = '${v}' ORDER BY requested_at DESC LIMIT 1`));
      // a falha e o aceite que continua valendo aparecem SEPARADOS; nada diz que a autorização foi perdida
      await expect(d.getByText('O aceite anterior continua valendo')).toBeVisible();
      expect(texto).not.toContain('Nada foi autorizado.');
      await shot(d, 'F-1-falha-e-aceite-mantido');
      expect(aceite(), 'o mesmo aceite, com o mesmo lock').toBe(antes);
      await d.getByRole('button', { name: 'Cancelar' }).click();
    } finally {
      await fecharExe(pidAtual()).catch(() => undefined);
      trocar('sem-indice');
      await abrirExe();
    }
    // com o acesso de volta, a execução no ambiente por execução segue com a lista ACEITA (o mesmo lock)
    await page.waitForTimeout(65_000);
    const x = await solicitar(nome, 'MANAGED');
    const { t } = await acompanhar(x, 'F-2', 900_000);
    expect(t.state).toBe('SUCCEEDED');
    const lockDaTentativa = sql(`SELECT coalesce(lock_sha256, '') FROM remote_attempt_environments WHERE attempt_id = '${t.attempt}'`);
    log(ARQ, 'F-2: execução depois da falha', { tentativa: t.attempt, lock: lockDaTentativa, aceite: antes.split('|')[1] });
    expect(lockDaTentativa).toBe(antes.split('|')[1]);
    expect(aceite()).toBe(antes);
  });

  test('E. poda do cache pelo limite (1 MiB), com wheels públicos pequenos, e o limite padrão de volta', async () => {
    test.skip(!quando('poda'));
    test.setTimeout(3_600_000);
    const nome = 'Robô cache';
    await comando('limpar-cache');
    await comando('cache-limite 1');
    await go(page, versao(nome));
    await garantirAceite(nome, 'E-aceite');
    const depoisDaResolucao = cache();
    const x = await solicitar(nome, 'MANAGED');
    const { t } = await acompanhar(x, 'E-poda');
    expect(t.state).toBe('SUCCEEDED');
    const preparo = sql(`SELECT coalesce(preparation_log, '') FROM remote_attempt_environment_reports WHERE attempt_id = '${t.attempt}'`);
    const baixados = preparo.split(/\r?\n/).filter((l) => /Downloading|Using cached/i.test(l));
    await expect.poll(() => cache().bytes, { timeout: 120_000, intervals: [3_000] }).toBeLessThan(0.8 * 1024 * 1024);
    const final = cache();
    log(ARQ, 'E: poda', { limite: '1 MiB (alvo 80%)', depois_da_resolucao: depoisDaResolucao, depois_da_execucao_e_poda: final, preparo: baixados });
    expect(final.arquivos, 'a poda deixa os mais recentes').toBeGreaterThan(0);
    const volta = await comando('cache-limite 2048');
    log(ARQ, 'E: limite padrão de volta', { uso: volta.usoDoCache });
  });
});
