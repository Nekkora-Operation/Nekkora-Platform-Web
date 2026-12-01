/**
 * VALIDADO NO LABORATÓRIO REAL em 01/12/2026 (frontlab-ag001, API e2b7d9a com a 078, Web 5f388c2, Client empacotado 90dfc37
 * SHA-256 c6c86abc…, sem mudança no Client): os 9 passos passaram na rodada 3 (33,6 min). Evidências em ../lab/evidencias.
 *
 * AGENDAMENTO-001 — ROTEIRO REAL dos Agendamentos (laboratório DESCARTÁVEL frontlab-ag001; API desta missão com a 078 e as
 * chaves ligadas SÓ nele; Web desta branch em 5201; CÓPIA DE LABORATÓRIO do Client empacotado 90dfc37, SEM mudança no Client).
 * Pressupõe o preparo (agendamento-001-preparo). Os horários são reais (alguns minutos à frente); o relógio do computador não
 * é alterado. Um cenário por vez, registrado em lab/evidencias/roteiro.txt.
 *
 *   FRONT_LAB_ID=frontlab-ag001 FRONT_PORTA=5201 AMB_LAB_DIR=../lab npx playwright test -c playwright.real.config.ts agendamento-001-roteiro
 *
 * 1–3. uma vez, alguns minutos à frente; o navegador FECHADO; a execução acontece, uma única solicitação, resultado entregue.
 * 4.   pausar antes da ocorrência: não dispara.
 * 5.   editar e reativar: o novo horário na tela e a execução nele.
 * 6.   máquina indisponível (aplicativo fechado): a oferta vence 5 min depois do previsto e NÃO executa ao reconectar.
 * 7.   recusa por autorização (a autorização da versão revogada pela tela): não iniciada, com o motivo.
 * 8.   reinício do agendador (o processo da Platform reiniciado perto do horário e depois do processamento): sem duplicação.
 * 9.   histórico e auditoria pela tela.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { Authenticator } from '../mock/totp';
import { confirmStepUp, LAB, signInWithTotp, type Person } from './support/lab';
import { abrirExe, fecharExe, GUARDADO, linhas, log, pidAtual, sql, vivo } from './support/ambiente';

const ARQ = 'roteiro.txt';
const SP = 'America/Sao_Paulo';
type G = { ana: { email: string; password: string; name: string; secret: string }; oficina: string; oficinaName: string; workspaceId: string; maquina: string; automacoes: Record<string, { automation: string; version: string }> };
const g = JSON.parse(readFileSync(GUARDADO, 'utf8')) as G;
const ana: Person = { email: g.ana.email, password: g.ana.password, name: g.ana.name, auth: new Authenticator(g.ana.secret), recoveryCodes: [] };
const ROBO = g.automacoes['Robô agendado'];
const PAGINA = `/o/${g.oficina}/agendamentos/${ROBO.automation}`;
const PLATFORM = `nekkora-${LAB}-platform-1`;
/** Cada rodada com nomes próprios (as rodadas anteriores ficam no histórico, identificadas). */
const RODADA = new Date().toISOString().slice(11, 16).replace(':', 'h');

/** Um horário local (São Paulo) daqui a pelo menos {@code min} minutos, cheio. */
function alvo(min: number) {
  const t = new Date(Math.ceil((Date.now() + min * 60_000) / 60_000) * 60_000);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: SP, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(t).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, at: t.getTime() };
}
const esperarAte = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms - Date.now())));
const agendamento = (nome: string) => sql(`SELECT schedule_id FROM remote_schedules WHERE organization_id = '${g.oficina}' AND name = '${nome}' AND state <> 4 ORDER BY created_at DESC LIMIT 1`);
const ocorrencias = (id: string) =>
  sql(`SELECT coalesce(string_agg(outcome || ':' || coalesce(reason, '-') || ':' || coalesce(remote_execution_id::text, '-'), ',' ORDER BY scheduled_for), '') FROM remote_schedule_occurrences WHERE schedule_id = '${id}'`)
    .split(',')
    .filter(Boolean);
const tentativa = (x: string) =>
  sql(`SELECT state || '|' || coalesce(to_char(offer_valid_until AT TIME ZONE 'UTC', 'HH24:MI:SS'), '-') || '|' || coalesce(to_char(started_at AT TIME ZONE 'UTC', 'HH24:MI:SS'), '-') || '|' || coalesce(to_char(ended_at AT TIME ZONE 'UTC', 'HH24:MI:SS'), '-') FROM remote_attempts WHERE remote_execution_id = '${x}' ORDER BY attempt_number DESC LIMIT 1`);

async function entrar(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signInWithTotp(page, ana);
  await page.goto('/organizacoes');
  await page.getByRole('button', { name: `Entrar em ${g.oficinaName}` }).click();
  await expect(page).toHaveURL(new RegExp(`/o/${g.oficina}$`));
  return page;
}

/**
 * O Python desta automação na máquina, pela tela da versão (o fluxo que já existe; o agendamento NÃO escolhe Python: guarda a
 * referência do que estiver escolhido). Sem isso o formulário impede (PYTHON_NOT_SELECTED), como deve.
 */
async function escolherPython(page: Page) {
  await page.goto(`/o/${g.oficina}/versoes/${ROBO.version}`);
  const secao = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Execução remota', exact: true }) });
  await expect(secao).toBeVisible({ timeout: 60_000 });
  const escolher = secao.getByRole('row').filter({ hasText: 'PC do laboratorio' }).getByRole('button', { name: 'Escolher o Python de PC do laboratorio' });
  if ((await escolher.count()) === 0) return;
  await escolher.click();
  const d = page.getByRole('alertdialog');
  const seletor = d.getByLabel('Python da máquina');
  await expect(seletor).toBeVisible({ timeout: 60_000 });
  const opcao = (await seletor.locator('option').allInnerTexts()).find((o) => /Python 3\.12\.\d+ · instalação/.test(o));
  expect(opcao, 'a instalação 3.12 foi informada pela máquina').toBeTruthy();
  await seletor.selectOption({ label: opcao! });
  await confirmStepUp(page, ana, 'Escolher este Python');
  await expect(d).toBeHidden({ timeout: 30_000 });
}

async function abrirPagina(page: Page) {
  await page.goto(PAGINA);
  await expect(page.getByRole('heading', { name: /^Agendamentos de Robô agendado/ })).toBeVisible({ timeout: 30_000 });
}

/** Cria pela tela (formulário + confirmação de identidade). Devolve o resumo mostrado. */
async function criar(page: Page, nome: string, w: { date: string; time: string }, recorrencia: 'ONCE' | 'DAILY') {
  await abrirPagina(page);
  await page.getByRole('button', { name: 'Criar agendamento' }).click();
  const d = page.getByRole('alertdialog');
  await d.getByLabel(/^Nome/).fill(nome);
  await d.getByLabel(/^Versão/).selectOption({ label: 'Versão 1' });
  await expect(d.getByLabel(/^Máquina/).locator('option')).toHaveCount(2, { timeout: 30_000 });
  await d.getByLabel(/^Máquina/).selectOption({ index: 1 });
  await d.getByLabel(/^Recorrência/).selectOption(recorrencia);
  if (recorrencia === 'ONCE') await d.getByLabel(/^Data/).fill(w.date);
  await d.getByLabel(/^Horário/).fill(w.time);
  await d.getByLabel(/^Fuso horário/).selectOption(SP);
  const resumo = d.getByRole('region', { name: 'Resumo do agendamento' });
  await expect(resumo).toContainText('Próxima ocorrência:', { timeout: 30_000 });
  await expect(d.getByRole('button', { name: 'Criar agendamento' })).toBeEnabled({ timeout: 30_000 });
  const texto = (await resumo.innerText()).replace(/\s+/g, ' ');
  await confirmStepUp(page, ana, 'Criar agendamento');
  await expect(page.getByText('Agendamento criado.')).toBeVisible({ timeout: 30_000 });
  return texto;
}

/** O cartão do agendamento: o ancestral mais próximo do título que já contém as ações. */
const cartao = (page: Page, nome: string) =>
  page.getByRole('heading', { name: new RegExp(`^${nome}`) }).locator('xpath=ancestor::*[.//button][1]');

async function acao(page: Page, nome: string, botao: 'Pausar' | 'Reativar' | 'Editar' | 'Excluir') {
  await abrirPagina(page);
  await cartao(page, nome).getByRole('button', { name: botao, exact: true }).click();
}

async function esperarOcorrencia(id: string, n: number, ate: number) {
  await expect.poll(() => ocorrencias(id).length, { timeout: Math.max(30_000, ate - Date.now()), intervals: [3_000] }).toBeGreaterThanOrEqual(n);
  return ocorrencias(id);
}

test.use({ actionTimeout: 30_000, navigationTimeout: 60_000 });

test('AGENDAMENTO-001: roteiro real (1–9)', async ({ browser }) => {
  test.setTimeout(3 * 3_600_000);
  if (!vivo(pidAtual())) await abrirExe();
  let page = await entrar(browser);
  await escolherPython(page);
  for (const nome of sql(`SELECT coalesce(string_agg(name, '|'), '') FROM remote_schedules WHERE organization_id = '${g.oficina}' AND state = 1`).split('|').filter(Boolean)) {
    await acao(page, nome, 'Pausar');
    await confirmStepUp(page, ana, 'Pausar');
    await expect(page.getByText(/Agendamento pausado/)).toBeVisible();
    log(ARQ, '0: agendamento ativo de rodada anterior pausado pela tela', nome);
  }
  log(ARQ, '0: Python da automação na máquina (pela tela da versão)', sql(`SELECT python_version FROM automation_python_selections WHERE automation_id = '${ROBO.automation}'`));

  // ---------------------------------------------------------------- 1–3: uma vez, com o navegador fechado
  const w1 = alvo(3);
  const resumo1 = await criar(page, `Uma vez — laboratório ${RODADA}`, w1, 'ONCE');
  log(ARQ, '1: criado (resumo da tela)', resumo1);
  const s1 = agendamento(`Uma vez — laboratório ${RODADA}`);
  await page.context().close(); // o navegador fechado: a Platform processa sozinha
  log(ARQ, '2: navegador fechado; previsto', new Date(w1.at).toISOString());
  const o1 = await esperarOcorrencia(s1, 1, w1.at + 3 * 60_000);
  log(ARQ, '2: ocorrência', o1);
  const x1 = o1[0].split(':')[2];
  expect(o1[0]).toMatch(/^1:-:/);
  await expect.poll(() => tentativa(x1).split('|')[0], { timeout: 5 * 60_000, intervals: [3_000] }).toBe('7');
  await expect.poll(() => sql(`SELECT count(*) FROM remote_attempt_results r JOIN remote_attempts t USING (attempt_id) WHERE t.remote_execution_id = '${x1}' AND r.file_name = 'agendado.json'`), { timeout: 3 * 60_000, intervals: [3_000] }).toBe('1');
  log(ARQ, '3: tentativa (estado|oferta|início|fim UTC)', tentativa(x1));
  log(ARQ, '3: processamento e solicitação', sql(`SELECT to_char(o.scheduled_for AT TIME ZONE 'UTC', 'HH24:MI:SS') || ' previsto; ' || to_char(o.processed_at AT TIME ZONE 'UTC', 'HH24:MI:SS.MS') || ' processado; ' || to_char(x.requested_at AT TIME ZONE 'UTC', 'HH24:MI:SS.MS') || ' solicitado' FROM remote_schedule_occurrences o JOIN remote_executions x ON x.remote_execution_id = o.remote_execution_id WHERE o.schedule_id = '${s1}'`));
  expect(sql(`SELECT count(*) FROM remote_executions x JOIN remote_schedule_occurrences o ON o.remote_execution_id = x.remote_execution_id WHERE o.schedule_id = '${s1}'`), 'uma única solicitação').toBe('1');
  expect(sql(`SELECT state FROM remote_schedules WHERE schedule_id = '${s1}'`), 'uma vez: encerrado').toBe('3');

  page = await entrar(browser);
  // ---------------------------------------------------------------- 4: pausar antes da ocorrência
  const w4 = alvo(3);
  await criar(page, `Diário — pausa e edição ${RODADA}`, w4, 'DAILY');
  const s4 = agendamento(`Diário — pausa e edição ${RODADA}`);
  await acao(page, `Diário — pausa e edição ${RODADA}`, 'Pausar');
  await confirmStepUp(page, ana, 'Pausar');
  await expect(page.getByText(/Agendamento pausado/)).toBeVisible();
  await esperarAte(w4.at + 90_000);
  expect(ocorrencias(s4), 'pausado: não dispara').toEqual([]);
  log(ARQ, '4: pausado antes do horário; nada aos 90 s depois', { previsto: new Date(w4.at).toISOString(), ocorrencias: ocorrencias(s4) });

  // ---------------------------------------------------------------- 5: editar e reativar
  const w5 = alvo(3);
  await acao(page, `Diário — pausa e edição ${RODADA}`, 'Editar');
  const d5 = page.getByRole('alertdialog');
  await d5.getByLabel(/^Horário/).fill(w5.time);
  await expect(d5.getByRole('region', { name: 'Resumo do agendamento' })).toContainText(w5.time, { timeout: 30_000 });
  await expect(d5.getByRole('button', { name: 'Salvar alterações' })).toBeEnabled({ timeout: 30_000 });
  await confirmStepUp(page, ana, 'Salvar alterações');
  await expect(page.getByText(/Agendamento salvo/)).toBeVisible();
  await acao(page, `Diário — pausa e edição ${RODADA}`, 'Reativar');
  await confirmStepUp(page, ana, 'Reativar');
  await expect(page.getByText(/Agendamento reativado/)).toBeVisible();
  const proxima = (await page.locator('dd').filter({ hasText: /de Brasília/ }).first().innerText()).replace(/\s+/g, ' ');
  log(ARQ, '5: próxima ocorrência na tela depois de editar e reativar', proxima);
  expect(proxima).toContain(w5.time);
  const o5 = await esperarOcorrencia(s4, 1, w5.at + 3 * 60_000);
  expect(o5[0]).toMatch(/^1:-:/);
  await expect.poll(() => tentativa(o5[0].split(':')[2]).split('|')[0], { timeout: 5 * 60_000, intervals: [3_000] }).toBe('7');
  log(ARQ, '5: ocorrência no novo horário (revisão)', sql(`SELECT revision_number || ' | ' || to_char(scheduled_for AT TIME ZONE 'UTC', 'HH24:MI') FROM remote_schedule_occurrences WHERE schedule_id = '${s4}'`));
  await acao(page, `Diário — pausa e edição ${RODADA}`, 'Pausar');
  await confirmStepUp(page, ana, 'Pausar');

  // ---------------------------------------------------------------- 8: reinício do agendador (sem duplicação)
  const w8 = alvo(3);
  await criar(page, `Uma vez — reinício ${RODADA}`, w8, 'ONCE');
  const s8 = agendamento(`Uma vez — reinício ${RODADA}`);
  await esperarAte(w8.at - 30_000);
  execFileSync('docker', ['restart', PLATFORM], { encoding: 'utf8' });
  log(ARQ, '8: Platform reiniciada 30 s antes do horário', new Date().toISOString());
  const o8 = await esperarOcorrencia(s8, 1, w8.at + 4 * 60_000);
  log(ARQ, '8: ocorrência depois do reinício', o8);
  execFileSync('docker', ['restart', PLATFORM], { encoding: 'utf8' });
  log(ARQ, '8: Platform reiniciada de novo depois do processamento', new Date().toISOString());
  await esperarAte(Date.now() + 90_000);
  expect(ocorrencias(s8), 'reinícios: uma única ocorrência').toHaveLength(1);
  expect(sql(`SELECT count(*) FROM remote_executions x JOIN remote_schedule_occurrences o ON o.remote_execution_id = x.remote_execution_id WHERE o.schedule_id = '${s8}'`)).toBe(o8[0].startsWith('1:') ? '1' : '0');
  if (o8[0].startsWith('1:')) await expect.poll(() => tentativa(o8[0].split(':')[2]).split('|')[0], { timeout: 5 * 60_000, intervals: [3_000] }).toBe('7');
  page = await entrar(browser);

  // ---------------------------------------------------------------- 6: máquina indisponível, sem execução tardia ao reconectar
  const w6 = alvo(3);
  await criar(page, `Uma vez — máquina fechada ${RODADA}`, w6, 'ONCE');
  const s6 = agendamento(`Uma vez — máquina fechada ${RODADA}`);
  await fecharExe(pidAtual());
  log(ARQ, '6: aplicativo fechado antes do horário', new Date().toISOString());
  const o6 = await esperarOcorrencia(s6, 1, w6.at + 3 * 60_000);
  log(ARQ, '6: ocorrência', o6);
  const x6 = o6[0].split(':')[2];
  log(ARQ, '6: tentativa logo depois (estado|oferta UTC)', tentativa(x6));
  expect(tentativa(x6).split('|')[1], 'a oferta vence 5 min depois do PREVISTO').toBe(new Date(w6.at + 5 * 60_000).toISOString().slice(11, 19));
  await esperarAte(w6.at + 5 * 60_000 + 75_000); // o prazo e a reconciliação periódica (60 s)
  await abrirExe();
  log(ARQ, '6: aplicativo reaberto depois do prazo', new Date().toISOString());
  await esperarAte(Date.now() + 90_000);
  const t6 = tentativa(x6);
  log(ARQ, '6: tentativa depois de reconectar (estado|oferta|início|fim)', t6);
  expect(t6.split('|')[0], 'expirada, não executada').toBe('12');
  expect(t6.split('|')[2], 'nunca iniciou').toBe('-');

  // ---------------------------------------------------------------- 7: recusa por autorização (revogada pela tela)
  const w7 = alvo(4);
  await criar(page, `Uma vez — sem autorização ${RODADA}`, w7, 'ONCE');
  const s7 = agendamento(`Uma vez — sem autorização ${RODADA}`);
  await page.goto(`/o/${g.oficina}/versoes/${ROBO.version}`);
  await page.getByRole('button', { name: new RegExp(`^Revogar a autorização para ${g.maquina}`) }).click();
  await confirmStepUp(page, ana, 'Revogar autorização');
  log(ARQ, '7: autorização da versão revogada pela tela', new Date().toISOString());
  const o7 = await esperarOcorrencia(s7, 1, w7.at + 3 * 60_000);
  log(ARQ, '7: ocorrência', o7);
  expect(o7[0]).toMatch(/^2:REMOTE_AUTHORIZATION_(REVOKED|MISSING):-$/);

  // ---------------------------------------------------------------- 9: histórico e auditoria pela tela
  await abrirPagina(page);
  for (const nome of [`Uma vez — laboratório ${RODADA}`, `Diário — pausa e edição ${RODADA}`, `Uma vez — sem autorização ${RODADA}`]) {
    const card = cartao(page, nome);
    await card.getByRole('button', { name: 'Ver o histórico das ocorrências' }).click();
    const hist = page.getByRole('region', { name: `Histórico de ${nome}` });
    await expect(hist).toBeVisible({ timeout: 30_000 });
    log(ARQ, `9: histórico na tela — ${nome}`, (await hist.innerText()).replace(/\s+/g, ' ').slice(0, 900));
    const atos = page.getByRole('region', { name: `Atos de ${nome}` });
    log(ARQ, `9: atos na tela — ${nome}`, (await atos.innerText()).replace(/\s+/g, ' ').slice(0, 900));
    await page.screenshot({ path: `${'../lab/evidencias'}/9-historico-${nome.replace(/[^a-z]+/gi, '-')}.png`, fullPage: true });
    await card.getByRole('button', { name: 'Ocultar o histórico' }).click();
  }
  log(ARQ, '9: trilha no banco', sql(`SELECT string_agg(s.name || ':' || e.act || ':' || coalesce(e.actor_membership_id::text, 'agendador'), ' | ' ORDER BY e.at) FROM remote_schedule_events e JOIN remote_schedules s USING (schedule_id) WHERE e.organization_id = '${g.oficina}'`));
  log(ARQ, 'fim: linhas do condutor', linhas().length);
});
