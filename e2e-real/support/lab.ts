import { expect, type Page } from '@playwright/test';
// módulo .mjs da ferramenta do laboratório (sem tipos)
// @ts-expect-error sem declaração de tipos
import { countMessages, latestToken } from '../../tools/lab/lab.mjs';
import { Authenticator } from '../../mock/totp';

export const LAB = process.env.FRONT_LAB_ID ?? 'frontlab-001';
/** Senha sintética das contas de ensaio (só existe no laboratório descartável). */
// PLATFORM-SENHA-001: cadastros novos seguem a política (12 a 20, maiúscula, minúscula, número e símbolo). As pessoas já
// gravadas no laboratório guardam a própria senha (antiga, fora da regra) e continuam entrando com ela.
export const PASSWORD = 'Ensaio#Front-2026';
export const LEGACY_PASSWORD = 'Ensaio-Front-V1-001-senha';

/** E-mail sintético único por execução (domínio .test, nunca entregue: a caixa é de homologação). */
export const syntheticEmail = (journey: string) =>
  `${journey}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}@ensaio.nekkora.test`;

export const messages = (kind: string, email: string): number => countMessages(LAB, kind, email) as number;

/** Espera a mensagem produzida pelo fluxo real chegar à caixa (o envio sai fora do caminho da resposta). */
export async function waitToken(kind: string, email: string, { after = 0, timeoutMs = 20_000 } = {}): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (messages(kind, email) > after) {
      const t = latestToken(LAB, kind, email) as string | null;
      if (t) return t;
    }
    if (Date.now() > deadline) throw new Error(`mensagem ${kind} não chegou à caixa`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

export interface Person {
  email: string;
  password: string;
  name: string;
  auth: Authenticator;
  recoveryCodes: string[];
}

/** Lê a chave manual exibida no cadastro do autenticador e devolve o gerador TOTP (só em memória do teste). */
export async function readAuthenticator(page: Page): Promise<Authenticator> {
  const label = await page.getByLabel(/^Chave de configuração:/).getAttribute('aria-label');
  return new Authenticator(label!.replace('Chave de configuração:', '').trim().replace(/\s+/g, ''));
}

/** Códigos de recuperação exibidos uma vez (guardados só na memória do teste). */
export async function readRecoveryCodes(page: Page): Promise<string[]> {
  const list = page.getByRole('list', { name: 'Códigos de recuperação' });
  await expect(list.getByRole('listitem').first()).toBeVisible();
  const codes = (await list.getByRole('listitem').allInnerTexts()).map((c) => c.trim());
  expect(codes.length).toBeGreaterThan(0);
  return codes;
}

/**
 * Sair pelo caminho atual da interface. Na área da organização o "Sair" fica dentro do menu da conta (o círculo com as
 * iniciais, no topo): o menu é aberto antes. Na área da identidade (organizações, segurança da conta) o botão está direto
 * no topo. Espera um dos dois aparecer antes de decidir, porque a tela pode ainda estar carregando.
 */
export async function signOut(page: Page) {
  const menu = page.getByRole('button', { name: /^Menu da conta: / });
  const direct = page.getByRole('button', { name: 'Sair', exact: true });
  await expect(menu.or(direct).first()).toBeVisible();
  if (await menu.isVisible()) {
    await menu.click();
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
  }
  await direct.click();
}

export async function identitySignIn(page: Page, email: string, password = PASSWORD) {
  await expect(page.getByRole('heading', { name: 'Entrar na Nekkora' })).toBeVisible();
  await page.getByRole('textbox', { name: /E-mail/ }).fill(email);
  await page.getByLabel(/^Senha/).fill(password);
  await page.getByLabel(/^Senha/).press('Enter');
}

/** Cadastro completo pelo navegador: pedido → mensagem da caixa → confirmação → entrada → primeiro fator. */
export async function signUpAndEnroll(page: Page, journey: string, email = syntheticEmail(journey)): Promise<Person> {
  const name = `Pessoa ${journey.toUpperCase()}`;
  await page.goto('/cadastro');
  await page.getByRole('textbox', { name: /E-mail/ }).fill(email);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByRole('heading', { name: 'Confira seu e-mail' })).toBeVisible();

  const token = await waitToken('IDENTITY_SIGNUP_CONFIRMATION', email);
  await page.goto(`/cadastro/confirmar#token=${token}`);
  await expect(page.getByRole('heading', { name: 'Conclua seu cadastro' })).toBeVisible();
  expect(page.url()).not.toContain(token);
  await page.getByLabel(/^Nome\*?$/).fill(name);
  await page.getByLabel(/^Senha\*?$/).fill(PASSWORD);
  await page.getByLabel(/^Confirmar senha\*?$/).fill(PASSWORD);
  await page.getByRole('button', { name: 'Concluir cadastro' }).click();
  await expect(page.getByRole('heading', { name: 'Cadastro concluído' })).toBeVisible();
  await page.getByRole('button', { name: 'Entrar' }).click();

  await identitySignIn(page, email);
  // API ate a 028: o primeiro login exige o cadastro do autenticador. API 029+ (segundo fator opcional): o login ja entra
  // e o autenticador e ATIVADO pela pessoa em Seguranca da conta, com a senha reconfirmada
  // Web atual: a primeira entrada depois do cadastro para na oferta "Proteja sua conta" (/conta/proteger)
  await page.waitForURL(/\/(entrar\/configurar-autenticador|organizacoes|conta\/proteger)$/);
  if (/\/(organizacoes|conta\/proteger)$/.test(page.url())) {
    const { auth, recoveryCodes } = await activateMfa(page, PASSWORD);
    return { email, password: PASSWORD, name, auth, recoveryCodes };
  }
  await page.getByRole('button', { name: 'Configurar autenticador' }).click();
  await expect(page.getByRole('heading', { name: 'Configure o autenticador' })).toBeVisible();
  const auth = await readAuthenticator(page);
  await page.getByRole('button', { name: 'Já adicionei a conta' }).click();
  await page.getByLabel(/Código do autenticador/).fill(await auth.next());
  await expect(page.getByRole('heading', { name: 'Guarde seus códigos de recuperação' })).toBeVisible();
  const recoveryCodes = await readRecoveryCodes(page);
  await page.getByLabel('Guardei meus códigos de recuperação em um local seguro.').check();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByRole('heading', { name: 'Tudo pronto' })).toBeVisible();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page).toHaveURL(/\/organizacoes$/);
  return { email, password: PASSWORD, name, auth, recoveryCodes };
}

/** Pessoa sem autenticação em duas etapas (API 029): só e-mail, senha e nome. */
export interface PersonWithoutMfa {
  email: string;
  password: string;
  name: string;
}

/** Cadastro pelo navegador SEM ativar a autenticação em duas etapas (API 029): termina nas organizações. */
export async function signUpWithoutMfa(page: Page, journey: string, email = syntheticEmail(journey)): Promise<PersonWithoutMfa> {
  const name = `Pessoa ${journey.toUpperCase()}`;
  await page.goto('/cadastro');
  await page.getByRole('textbox', { name: /E-mail/ }).fill(email);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByRole('heading', { name: 'Confira seu e-mail' })).toBeVisible();
  const token = await waitToken('IDENTITY_SIGNUP_CONFIRMATION', email);
  await page.goto(`/cadastro/confirmar#token=${token}`);
  await page.getByLabel(/^Nome\*?$/).fill(name);
  await page.getByLabel(/^Senha\*?$/).fill(PASSWORD);
  await page.getByLabel(/^Confirmar senha\*?$/).fill(PASSWORD);
  await page.getByRole('button', { name: 'Concluir cadastro' }).click();
  await expect(page.getByRole('heading', { name: 'Cadastro concluído' })).toBeVisible();
  await page.getByRole('button', { name: 'Entrar' }).click();
  await identitySignIn(page, email);
  // Web atual: a primeira entrada para na oferta "Proteja sua conta"; esta pessoa segue sem ativar
  await page.waitForURL(/\/(organizacoes|conta\/proteger)$/);
  if (/\/conta\/proteger$/.test(page.url())) await page.getByRole('button', { name: 'Seguir sem a verificação em duas etapas' }).click();
  await expect(page).toHaveURL(/\/organizacoes$/);
  return { email, password: PASSWORD, name };
}

/** Ativação voluntária pela tela (API 029), a partir de qualquer página da identidade: senha, QR, código, códigos. */
export async function activateMfa(page: Page, password: string): Promise<{ auth: Authenticator; recoveryCodes: string[] }> {
  await page.goto('/conta');
  await page.getByRole('button', { name: 'Ativar autenticação em duas etapas' }).click();
  await page.getByRole('button', { name: 'Começar' }).click();
  await confirmPassword(page, password, 'Continuar');
  await expect(page.getByLabel('QR Code para configurar o aplicativo autenticador')).toBeVisible();
  const auth = await readAuthenticator(page);
  await page.getByRole('button', { name: 'Já adicionei a conta' }).click();
  await page.getByLabel(/Código do aplicativo autenticador/).fill(await auth.next());
  await expect(page.getByText('Guarde estes códigos agora.')).toBeVisible();
  const recoveryCodes = await readRecoveryCodes(page);
  await page.getByLabel('Guardei meus códigos de recuperação em um local seguro.').check();
  await page.getByRole('button', { name: 'Concluir' }).click();
  await expect(page.getByText('Autenticação em duas etapas ativada.')).toBeVisible();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page).toHaveURL(/\/organizacoes$/);
  return { auth, recoveryCodes };
}

/** Confirma um diálogo de ação sensível com a SENHA (sessão sem autenticação em duas etapas, API 029). */
export async function confirmPassword(page: Page, password: string, confirmLabel: string) {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByLabel('Código do seu aplicativo autenticador')).toHaveCount(0);
  await dialog.getByLabel(/^Sua senha/).fill(password);
  await dialog.getByRole('button', { name: confirmLabel }).click();
}

/** Entrada completa com TOTP (pessoa já cadastrada). */
export async function signInWithTotp(page: Page, person: Person) {
  await page.goto('/entrar');
  await identitySignIn(page, person.email, person.password);
  await expect(page).toHaveURL(/\/entrar\/verificacao$/);
  await page.getByLabel('Código de autenticação').fill(await person.auth.next());
  await expect(page).toHaveURL(/\/organizacoes$/);
}

/**
 * Confirma um diálogo de ato sensível com o próximo código do autenticador. Identidade: o código vem antes do ato.
 * Organização (PLATFORM-V2-001, T01): o ato vai primeiro; o código só é pedido se a API responder step_up_required (fora
 * da hora de uma confirmação anterior). Devolve se o código foi pedido.
 */
/**
 * PLATFORM-AGENT-V2-002, T09: na página da automação, "Nova versão" só abre o formulário (nada é gravado); a versão nasce
 * quando a Platform aceita o ZIP, e a tela leva ao rascunho criado. Devolve o endereço da página da versão.
 */
export async function newVersionWithPackage(page: Page, zipPath: string): Promise<string> {
  await page.getByRole('button', { name: 'Nova versão' }).click();
  await expect(page).toHaveURL(/\/automacoes\/[0-9a-f-]{36}\/nova-versao$/);
  await page.getByLabel('Arquivo .zip do pacote').setInputFiles(zipPath);
  await page.getByRole('button', { name: 'Enviar o pacote e criar o rascunho' }).click();
  await expect(page).toHaveURL(/\/versoes\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Rascunho criado com o pacote conferido pela Platform.')).toBeVisible();
  return page.url();
}

export async function confirmStepUp(page: Page, person: Person, confirmLabel: string): Promise<boolean> {
  const dialog = page.getByRole('alertdialog');
  const code = dialog.getByLabel('Código do seu aplicativo autenticador');
  const confirm = dialog.getByRole('button', { name: confirmLabel });
  if (await code.isVisible()) {
    await code.fill(await person.auth.next());
    await confirm.click();
    return true;
  }
  await confirm.click();
  await Promise.race([dialog.waitFor({ state: 'hidden' }), code.waitFor({ state: 'visible' }), dialog.getByRole('alert').first().waitFor({ state: 'visible' })]);
  if (!(await code.isVisible())) return false;
  await code.fill(await person.auth.next());
  await confirm.click();
  return true;
}

/**
 * PLATFORM-AGENT-V2-002, T07 — Workers é a entrada única: Criar Worker (sem Agent, sem código, sem execução). Espera a
 * confirmação na tela; recusa (por exemplo, limite de Workers) fica no diálogo para o teste conferir.
 */
export async function createWorker(page: Page, org: string, workerName: string) {
  await page.goto(`/o/${org}/workers`);
  await page.getByRole('heading', { name: 'Máquinas', level: 1 }).waitFor();
  await page.getByRole('button', { name: 'Cadastrar máquina' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByLabel(/^Nome da máquina/).fill(workerName);
  await dialog.getByRole('button', { name: 'Cadastrar máquina' }).click();
}

/** T07: "Vincular Agent" na linha do Worker (código para ESSE Worker, com step-up); devolve o código de uso único. */
export async function linkAgent(page: Page, person: Person, workerName: string, machineName: string): Promise<string> {
  await page.getByRole('button', { name: `Vincular Agent a ${workerName}` }).click();
  await page.getByRole('alertdialog').getByLabel(/^Nome da máquina/).fill(machineName);
  await confirmStepUp(page, person, 'Gerar código');
  return (await page.getByLabel('Código de uso único').innerText()).trim();
}

/** T07: Workers → Criar Worker → Vincular Agent. Devolve o código de pareamento (aparece só na tela). */
export async function pairNewWorker(page: Page, org: string, person: Person, workerName: string, machineName: string): Promise<string> {
  await createWorker(page, org, workerName);
  await expect(page.getByText(`Máquina ${workerName} cadastrada, sem computador vinculado.`, { exact: false })).toBeVisible();
  return linkAgent(page, person, workerName, machineName);
}

/** T07: texto da lista de Workers (máquina vinculada e comunicação aparecem na linha do Worker). */
export async function workersText(page: Page, org: string): Promise<string> {
  await page.goto(`/o/${org}/workers`);
  const region = page.getByRole('region', { name: 'Lista de máquinas' });
  await region.waitFor({ timeout: 15_000 });
  return region.innerText().catch(() => '');
}

/**
 * PLATFORM-FLUXO-002 — "Ativar automação" pela TELA (Administração › Licenças e automações): ambiente de trabalho →
 * automação → Workers (só os informados; nenhum vem marcado) → conferência → "Ativar execução e monitoramento". Espera o
 * resumo do resultado. {@code validUntil} (AAAA-MM-DD): só no modelo anterior, quando há Worker.
 */
export async function activateAutomation(
  page: Page,
  person: Person,
  org: string,
  opts: { workspace: string; automation: string; workers?: string[]; validUntil?: string },
) {
  await page.waitForTimeout(3_000);
  await page.goto(`/o/${org}/administracao/licencas`);
  // falha transitória da leitura (ex.: Platform recém-recriada): espera e usa o próprio "Tentar novamente", como a pessoa
  const ativar = page.getByRole('button', { name: 'Ativar automação' });
  for (let vez = 0; vez < 4; vez++) {
    const retry = page.getByRole('button', { name: 'Tentar novamente' }).first();
    await Promise.race([ativar.waitFor({ timeout: 30_000 }), retry.waitFor({ timeout: 30_000 })]).catch(() => undefined);
    if (await ativar.isVisible()) break;
    await page.waitForTimeout(20_000);
    if (await retry.isVisible()) await retry.click();
    else await page.reload();
  }
  const d = page.getByRole('alertdialog');
  const ambiente = d.getByLabel('1. Ambiente de trabalho');
  const confirmar = d.getByRole('button', { name: 'Ativar execução e monitoramento' });
  // leituras recusadas pelo limite de frequência (nenhum limite é zerado): como a pessoa faria, fecha-se o diálogo, espera-se,
  // usa-se o "Tentar novamente" do aviso de permissões (sem elas o diálogo não sabe quem age e não prepara a proteção contra
  // repetição) e abre-se de novo
  const permissoes = page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: 'Não foi possível carregar suas permissões.' });
  for (let vez = 0; ; vez++) {
    if (vez >= 5) throw new Error('o diálogo "Ativar automação" não ficou pronto (leituras recusadas)');
    if (await permissoes.isVisible()) {
      await page.waitForTimeout(20_000);
      await permissoes.getByRole('button', { name: 'Tentar novamente' }).click();
      await expect(permissoes).toHaveCount(0, { timeout: 30_000 }).catch(() => undefined);
      continue;
    }
    await ativar.click();
    const falhou = d.getByText('Não foi possível carregar os ambientes de trabalho. Feche e tente de novo.');
    await Promise.race([ambiente.waitFor({ timeout: 30_000 }), falhou.waitFor({ timeout: 30_000 })]).catch(() => undefined);
    if (await ambiente.isVisible()) {
      await ambiente.selectOption({ label: opts.workspace });
      const select = d.getByLabel('2. Automação');
      await expect(select.locator('option', { hasText: opts.automation })).toHaveCount(1);
      const value = await select.locator('option', { hasText: opts.automation }).getAttribute('value');
      await select.selectOption(value!);
      for (const w of opts.workers ?? []) await d.getByRole('checkbox', { name: w }).check();
      if (opts.validUntil) await d.getByLabel('Validade das autorizações').fill(opts.validUntil);
      if (await expect(confirmar).toBeEnabled({ timeout: 30_000 }).then(() => true, () => false)) break;
    }
    await d.getByRole('button', { name: 'Cancelar' }).click();
    await page.waitForTimeout(20_000);
  }
  await confirmStepUp(page, person, 'Ativar execução e monitoramento');
  // o resumo é um aviso de sucesso (status) ou, com algo pendente, de atenção (alert)
  await expect(page.getByRole('alert').or(page.getByRole('status')).filter({ hasText: `${opts.automation}:` }).first()).toBeVisible({ timeout: 30_000 });
}

/**
 * PLATFORM-FLUXO-002 — a antiga lista de Supervisão ficou em Execuções (acompanhamento unificado). As linhas da lista, as
 * do Agent anterior (origem "Agent anterior") e o texto da lista inteira, em "Histórico" com todo o período (o que já tem
 * desfecho e as pendências) ou em "Em andamento" (o que ainda não terminou; a aba se atualiza sozinha a cada 30 s).
 */
export const executionRows = (page: Page) => page.getByRole('region', { name: 'Lista de execuções' }).locator('tbody tr');
export const localRunLinks = (page: Page) => executionRows(page).filter({ hasText: 'Agent anterior' }).getByRole('link', { name: /^Execução de / });
export async function openExecutions(page: Page, org: string, tab: 'andamento' | 'historico') {
  await page.goto(tab === 'historico' ? `/o/${org}/execucoes?aba=historico&periodo=all` : `/o/${org}/execucoes`);
  await expect(page.getByRole('tab', { name: tab === 'historico' ? 'Histórico' : 'Em andamento' })).toHaveAttribute('aria-selected', 'true');
}
export async function executionsText(page: Page, org: string): Promise<string> {
  await openExecutions(page, org, 'historico');
  const region = page.getByRole('region', { name: 'Lista de execuções' });
  await region.waitFor({ timeout: 20_000 }).catch(() => undefined);
  return region.innerText().catch(() => '');
}

/** AAAA-MM-DD daqui a {@code days} dias (validade das autorizações no modelo anterior). */
export const dayFromNow = (days: number) => {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * AMBIENTE-PYTHON-002 (077): as dependências são salvas NA VERSÃO (seção "Dependências Python" da página da versão). Com
 * `add`, inclui uma biblioteca (nome e versão exata) antes de salvar; sem, salva só as do pacote. A página já deve estar
 * aberta na versão.
 */
export async function saveVersionDependencies(page: Page, add?: { name: string; version: string }) {
  const deps = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Dependências Python' }) });
  await deps.waitFor();
  if (add) {
    await deps.getByLabel('Biblioteca', { exact: true }).fill(add.name);
    await deps.getByLabel('Versão', { exact: true }).fill(add.version);
    await deps.getByRole('button', { name: 'Incluir biblioteca' }).click();
    await deps.getByText('Alterações não salvas').waitFor({ timeout: 30_000 });
  }
  await deps.getByRole('button', { name: /^Salvar dependências da versão/ }).click();
  await deps.getByText(/salvas \(revisão \d+\)/).waitFor({ timeout: 30_000 });
}
