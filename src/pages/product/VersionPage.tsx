import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Link as RouterLink, useLocation, useParams } from 'react-router';
import { Alert, Badge, Button, Card, Heading, Input, Link, Stack, StateView, Text, Textarea } from 'nekkora-lib';
import { hasReason, isApiError } from '../../api/http';
import {
  ARTIFACT_MAX_BYTES,
  getAutomationVersion,
  localSha256,
  publishAutomationVersion,
  updateAutomationVersionDraft,
  uploadDraftPackage,
  type LifecycleVersion,
  type UploadHandle,
} from '../../api/lifecycle';
import { getAutomation } from '../../api/product';
import { useInternalArea } from '../../area/InternalShell';
import { useSession } from '../../area/session';
import { useWorkspacePermissions } from '../../area/useWorkspacePermissions';
import { PermissionsUnverified } from '../../area/PermissionsUnverified';
import { orgPath } from '../../auth/organization';
import { StepUpDialog } from '../../components/StepUpDialog';
import { useResource } from '../../hooks/useResource';
import { orgStepUp } from '../access/shared';
import { LocalRunAuthorizations } from '../agents/LocalRunAuthorizations';
import { RemoteExecutions } from '../agents/RemoteExecutions';
import { RemoteUnavailableNotice, useRemoteExecutionAvailable } from '../../components/RemoteUnavailable';
import { LoadErrorState, NotFoundState, PageHeader, isMissing } from './shared';
import { compareTechnical, PublishSummary, type Reviewed } from './PublishSummary';
import { DownloadPackage } from './DownloadPackage';
import { VersionDependencies } from './VersionDependencies';
import { VersionDetailsDialog } from './VersionDetailsDialog';
import { uploadOutcome } from './uploadOutcome';
import { checkCommand, DEFAULT_RUNTIME, draftRefusal, mib, PackageBrief } from './draftPackage';
import './shared.css';
import './version.css';
import '../../identity/identity.css';

type Upload =
  | { phase: 'idle' }
  | { phase: 'sending'; sent: number; total: number }
  | { phase: 'done' }
  | { phase: 'refused'; text: string }
  | { phase: 'uncertain' }
  /** `unknown`: sem SHA-256 local (Web Crypto indisponível) não há como comparar; mostra o que a Platform tem. */
  | { phase: 'reconciled'; arrived: 'yes' | 'no' | 'unknown'; hasPackage: boolean }
  /** T09: o rascunho mudou desde a leitura (outra aba ou pessoa enviou, ou foi publicado): nada sobrescrito. */
  | { phase: 'changed'; fresh: LifecycleVersion | null };

type Message = { tone: 'success' | 'danger' | 'warning'; text: string };

/** Uma versão salva com N argumentos, em palavras ("1 argumento configurado"). */
export const argumentsCount = (n: number) => (n === 0 ? 'Nenhum argumento configurado' : `${n} ${n === 1 ? 'argumento configurado' : 'argumentos configurados'}`);

/** Recusa ou incerteza de uma alteração do rascunho (ambiente ou argumentos), sem reenviar nada sozinho. */
function draftSaveMessage(e: unknown, what: 'runtime' | 'arguments'): Message {
  if (isApiError(e, 'conflict')) return { tone: 'danger', text: 'A versão já foi publicada e não pode mudar. Crie uma nova versão.' };
  if (isApiError(e, 'network', 'unexpected', 'internal_error'))
    return {
      tone: 'warning',
      text: `Não foi possível confirmar se ${what === 'arguments' ? 'os argumentos foram salvos' : 'o ambiente de execução foi salvo'}. Atualize a página e confira antes de salvar de novo.`,
    };
  return { tone: 'danger', text: `${what === 'arguments' ? 'Os argumentos não foram aceitos' : 'O ambiente de execução não foi aceito'}. Confira o campo.` };
}

/**
 * /o/{org}/versoes/:versionId — versão da automação (detalhe do ciclo de vida). Publicada: imutável (mudança = nova
 * versão). Publicar NÃO executa nem autoriza execução.
 *
 * VERSAO-UI-001 — ordem da página: cabeçalho (com "Detalhes da versão"); Python e dependências; Configurações avançadas
 * (argumentos); e os controles de pacote, publicação, autorização e execução. O ambiente de execução e os argumentos são
 * o mesmo PATCH do rascunho, mas cada botão envia SÓ o seu campo: a API mantém o que não veio (o outro campo nunca é
 * apagado nem volta a um valor antigo). As dependências têm a sua própria gravação e não tocam no comando.
 */
export function VersionPage() {
  const { org, expired } = useSession();
  const remoteAvailable = useRemoteExecutionAvailable();
  const { versionId = '' } = useParams();
  const version = useResource(() => getAutomationVersion(org, versionId), [org, versionId]);
  const v = version.status === 'ready' ? version.data : undefined;
  const automation = useResource(() => (v ? getAutomation(org, v.automationId!) : new Promise<never>(() => {})), [org, v?.automationId]);
  const perms = useWorkspacePermissions(v?.workspaceId);
  const area = useInternalArea();
  const can = (p: 'automation.manage' | 'automation.publish') => perms.status === 'ready' && perms.has(p);

  const [file, setFile] = useState<File | null>(null);
  const [fileProblem, setFileProblem] = useState<string | undefined>();
  const [localHash, setLocalHash] = useState<string | null>(null);
  const [upload, setUpload] = useState<Upload>({ phase: 'idle' });
  const handle = useRef<UploadHandle | null>(null);
  const sending = useRef(false);
  /** Chegada da página "Nova versão" (T09): o rascunho acabou de nascer com o pacote aceito. */
  const created = (useLocation().state as { draftCreated?: boolean } | null)?.draftCreated === true;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsButton = useRef<HTMLButtonElement>(null);
  // ambiente de execução e argumentos: o estado completo do formulário fica aqui, com a seção recolhida ou aberta
  const [runtime, setRuntime] = useState('');
  const [runtimeMsg, setRuntimeMsg] = useState<Message | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | undefined>();
  const [savingRuntime, setSavingRuntime] = useState(false);
  const [args, setArgs] = useState('');
  const [argsMsg, setArgsMsg] = useState<Message | null>(null);
  const [argsError, setArgsError] = useState<string | undefined>();
  const [savingArgs, setSavingArgs] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const argsField = useRef<HTMLTextAreaElement>(null);
  const [publishing, setPublishing] = useState(false);
  /**
   * Pacote conferido, fixado ao abrir a publicação (T05): é exatamente o que vai na expectativa do POST; a API recusa (409)
   * se o rascunho mudar até lá. Os dados de apresentação ficam fixados junto, para o diálogo não mudar sob a pessoa.
   */
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  /** "Conferir identificação técnica": fechado por padrão; só para quem precisa comparar o arquivo. */
  const [technical, setTechnical] = useState(false);
  const [compare, setCompare] = useState('');
  const [publishMsg, setPublishMsg] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);

  // cada campo acompanha só o seu valor salvo: gravar o ambiente não reescreve os argumentos na tela, e vice-versa
  const savedArgs = (v?.arguments ?? []).join('\n');
  useEffect(() => {
    if (v) setRuntime(v.runtime ?? '');
  }, [v?.automationVersionId, v?.runtime]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (v) setArgs(savedArgs);
  }, [v?.automationVersionId, savedArgs]); // eslint-disable-line react-hooks/exhaustive-deps

  // erro de validação dos argumentos: a seção abre e o campo recebe o foco (a mensagem fica ligada a ele)
  useEffect(() => {
    if (argsError && advancedOpen) argsField.current?.focus();
  }, [argsError, advancedOpen]);

  // sair da página interrompe o envio no navegador (o resultado pode ser conferido ao voltar)
  useEffect(() => () => handle.current?.abort(), []);

  if (version.status === 'loading') return <StateView status="loading" title="Carregando versão…" />;
  if (version.status === 'error') {
    if (isApiError(version.error, 'unauthenticated')) {
      expired();
      return null;
    }
    if (isMissing(version.error)) return <NotFoundState title="Versão não encontrada." back={{ to: orgPath.workspaces(org), label: 'Voltar para ambientes de trabalho' }} />;
    return <LoadErrorState error={version.error} onRetry={version.refresh} page />;
  }

  const data = version.data;
  const draft = data.status === 'DRAFT';
  const art = data.artifact ?? null;
  const name = automation.status === 'ready' ? automation.data.name : 'Automação';
  const back = { to: orgPath.automation(org, data.automationId!), label: `Voltar para ${name}` };
  const editCommand = draft && can('automation.manage');
  const savedArgsList = data.arguments ?? [];
  const argsDirty = editCommand && args !== savedArgs;

  const choose = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    setUpload({ phase: 'idle' });
    setLocalHash(null);
    setFile(null);
    setFileProblem(undefined);
    if (!f) return;
    if (f.size === 0) return setFileProblem('O arquivo está vazio.');
    if (f.size > ARTIFACT_MAX_BYTES) return setFileProblem(`O arquivo tem ${mib(f.size)}; o limite é 50 MiB.`);
    if (!/\.zip$/i.test(f.name)) return setFileProblem('Escolha o arquivo .zip do pacote.');
    setFile(f);
    setLocalHash(await localSha256(f).catch(() => null));
  };

  /**
   * T09: o pacote vai pelo PUT do rascunho da automação com a expectativa do que esta tela mostra (este rascunho e o
   * SHA-256 do pacote atual, ou nenhum): se outra aba ou pessoa trocou o pacote, ou publicou, a API recusa (409
   * draft_changed) e nada é sobrescrito. Um envio por vez; nunca reenvia sozinho.
   */
  const send = () => {
    if (!file || sending.current || version.refreshing) return;
    sending.current = true;
    const expected = { draftVersionId: versionId, sha256: art?.sha256 ?? null };
    setUpload({ phase: 'sending', sent: 0, total: file.size });
    const h = uploadDraftPackage(org, data.automationId!, file, expected, (sent, total) => setUpload({ phase: 'sending', sent, total }));
    handle.current = h;
    h.promise
      .then(() => {
        setUpload({ phase: 'done' });
        version.refresh();
      })
      .catch(async (e) => {
        const outcome = uploadOutcome(e);
        if (outcome === 'expired') return expired();
        if (hasReason(e, 'conflict', 'draft_changed')) {
          // relê o rascunho para mostrar qual pacote ficou; a expectativa do próximo envio passa a ser a dele
          const fresh = await getAutomationVersion(org, versionId).catch(() => null);
          version.refresh();
          return setUpload({ phase: 'changed', fresh });
        }
        setUpload(outcome === 'uncertain' ? { phase: 'uncertain' } : { phase: 'refused', text: draftRefusal(e, art?.sha256 ? 'previous' : 'empty') });
      })
      .finally(() => {
        handle.current = null;
        sending.current = false;
      });
  };

  /** Conferência depois de envio interrompido: lê a versão de novo; chegou se o sha256 do servidor for o dos bytes locais. */
  const reconcile = async () => {
    try {
      const fresh = await getAutomationVersion(org, versionId);
      version.refresh();
      const serverSha256 = fresh.artifact?.sha256 ?? null;
      const arrived = !localHash ? 'unknown' : serverSha256 === localHash ? 'yes' : 'no';
      setUpload({ phase: 'reconciled', arrived, hasPackage: !!serverSha256 });
    } catch (e) {
      if (isApiError(e, 'unauthenticated')) return expired();
      setUpload({ phase: 'uncertain' });
    }
  };

  /** Salva SÓ o ambiente de execução (em branco: o padrão python3.12); os argumentos salvos ficam como estão. */
  const saveRuntime = async () => {
    if (savingRuntime) return;
    const command = checkCommand(runtime.trim() || DEFAULT_RUNTIME, '');
    if (!command.ok) {
      setRuntimeMsg(null);
      return setRuntimeError(command.text);
    }
    setRuntimeError(undefined);
    setRuntimeMsg(null);
    setSavingRuntime(true);
    try {
      await updateAutomationVersionDraft(org, versionId, { runtime: command.runtime });
      setRuntimeMsg({ tone: 'success', text: 'Ambiente de execução salvo. Os argumentos não mudaram.' });
      version.refresh();
    } catch (e) {
      if (isApiError(e, 'unauthenticated')) return expired();
      setRuntimeMsg(draftSaveMessage(e, 'runtime'));
    } finally {
      setSavingRuntime(false);
    }
  };

  /** Salva SÓ os argumentos (na ordem, um por linha); o ambiente de execução salvo fica como está. */
  const saveArgs = async () => {
    if (savingArgs) return;
    const command = checkCommand('', args);
    if (!command.ok) {
      setArgsMsg(null);
      setAdvancedOpen(true);
      return setArgsError(command.text);
    }
    setArgsError(undefined);
    setArgsMsg(null);
    setSavingArgs(true);
    try {
      await updateAutomationVersionDraft(org, versionId, { arguments: command.arguments });
      setArgsMsg({ tone: 'success', text: 'Argumentos salvos. O ambiente de execução não mudou.' });
      version.refresh();
    } catch (e) {
      if (isApiError(e, 'unauthenticated')) return expired();
      setArgsMsg(draftSaveMessage(e, 'arguments'));
    } finally {
      setSavingArgs(false);
    }
  };

  const comparison = compareTechnical(compare, reviewed);
  const openPublish = () => {
    if (!art?.sha256 || !art?.fingerprint) return;
    setReviewed({
      sha256: art.sha256,
      fingerprint: art.fingerprint,
      fingerprintRule: art.fingerprintRule ?? null,
      kind: art.packageKind === 'EXTERNAL_PYTHON' ? 'EXTERNAL_PYTHON' : 'STUDIO',
      sizeBytes: art.sizeBytes ?? null,
      filesCount: art.filesCount ?? null,
      packageName: art.packageName ?? null,
      packageVersion: art.packageVersion ?? null,
      receivedAt: art.receivedAt ?? null,
      // nome do arquivo só quando é, comprovadamente, o que este navegador enviou (mesmo SHA-256)
      fileName: file && localHash && localHash === art.sha256 ? file.name : null,
    });
    setTechnical(false);
    setCompare('');
    setPublishMsg(null);
    setPublishing(true);
  };

  const uploadsHere = draft && can('automation.manage');
  const downloadsHere = !draft && !!art?.sha256 && can('automation.manage');

  return (
    <Stack gap={6}>
      <PageHeader
        title={`${name} — versão ${data.versionNumber ?? ''}`}
        subtitle="Versão da automação"
        back={back}
        onRefresh={version.refresh}
        refreshing={version.refreshing}
        actions={
          <Button ref={detailsButton} variant="secondary" size="sm" leftIcon="info" onClick={() => setDetailsOpen(true)}>
            Detalhes
          </Button>
        }
      />
      {perms.status === 'unknown' && (
        <PermissionsUnverified actions={draft ? 'Enviar o pacote, Publicar versão e a execução local' : 'As ações de execução local e de execução remota'} onRetry={perms.retry} />
      )}

      {created && draft && upload.phase === 'idle' && (
        <Alert tone="success" title="Rascunho criado com o pacote conferido pela Platform.">
          A versão {data.versionNumber} passou a existir quando a Platform aceitou o pacote e já está salva, mesmo que você
          saia desta página. Nada foi publicado nem executado: revise abaixo e publique quando quiser.
        </Alert>
      )}

      {!draft && (
        <Alert tone="info" title="Versão publicada: não muda mais.">
          Para alterar comando ou pacote, crie uma nova versão na automação. Publicar não executa nada nem autoriza
          execução: a execução local depende de uma autorização para uma máquina, no ambiente de trabalho (
          <Link as={RouterLink} to={orgPath.workspace(org, data.workspaceId!)}>
            abrir o ambiente de trabalho
          </Link>
          ), e do início confirmado pela pessoa no Agent.
        </Alert>
      )}

      {/* 2. Python e dependências */}
      <section className="pw-prod__section" aria-labelledby="python-titulo">
        <Heading level={2} id="python-titulo" className="pw-prod__section-title">
          Python e dependências
        </Heading>
        {/* mesmo desenho do bloco "Dependências": título acima do cartão */}
        <div className="pw-version__block" role="group" aria-labelledby="ambiente-titulo">
          <Heading level={3} id="ambiente-titulo" className="pw-prod__section-title">
            Ambiente de execução
          </Heading>
          <Card variant="outlined" padding="lg">
            <Stack gap={3}>
              <Text variant="body-sm" color="secondary" id="ambiente-explicacao">
                É o Python que esta versão declara, no formato python3.N. Ele não escolhe o Python da máquina: na execução, cada
                máquina usa o Python selecionado para ela.
              </Text>
              {editCommand ? (
                <div className="pw-version__runtime">
                  <Input
                    label="Ambiente de execução"
                    value={runtime}
                    onChange={(e) => (setRuntime(e.target.value), setRuntimeError(undefined))}
                    hint="Formato python3.N. Em branco: python3.12."
                    error={runtimeError}
                    autoComplete="off"
                  />
                  <span className="pw-version__runtime-button">
                    <Button variant="secondary" loading={savingRuntime} onClick={() => void saveRuntime()}>
                      Salvar ambiente de execução
                    </Button>
                  </span>
                </div>
              ) : (
                <Text>
                  <code>{data.runtime ?? '—'}</code>
                </Text>
              )}
              {runtimeMsg && <Alert tone={runtimeMsg.tone}>{runtimeMsg.text}</Alert>}
            </Stack>
          </Card>
        </div>
        {/* AMBIENTE-PYTHON-002: Enviar pacote -> Conferir dependencias -> Autorizar preparo na maquina -> Executar */}
        <VersionDependencies versionId={versionId} versionNumber={data.versionNumber} packageSha={art?.sha256 ?? null} canManage={can('automation.manage')} />
      </section>

      {/* 3. Configurações avançadas: argumentos (o estado fica na página; recolher não limpa nada) */}
      <section className="pw-prod__section" aria-labelledby="avancadas-titulo">
        <details className="pw-version__advanced" open={advancedOpen} onToggle={(e) => setAdvancedOpen((e.currentTarget as HTMLDetailsElement).open)}>
          <summary>
            <span className="pw-version__summary">
              <Heading level={2} id="avancadas-titulo" className="pw-prod__section-title">
                Configurações avançadas
              </Heading>
              <span className="pw-version__summary-state">
                <Text as="span" variant="body-sm" color="secondary">
                  {argumentsCount(savedArgsList.length)}
                </Text>
                {argsDirty && <Badge tone="warning">Alterações não salvas</Badge>}
              </span>
            </span>
          </summary>
          <Card variant="outlined" padding="lg">
            {editCommand ? (
              <div className="pw-version__block">
                <Textarea
                  ref={argsField}
                  label="Argumentos de execução — opcional"
                  value={args}
                  onChange={(e) => (setArgs(e.target.value), setArgsError(undefined))}
                  hint="Informe um argumento por linha, somente se sua automação precisar. Até 20, cada um com até 200 caracteres."
                  error={argsError}
                />
                <span>
                  <Button variant="secondary" loading={savingArgs} onClick={() => void saveArgs()}>
                    Salvar argumentos
                  </Button>
                </span>
                {argsMsg && <Alert tone={argsMsg.tone}>{argsMsg.text}</Alert>}
              </div>
            ) : (
              <div className="pw-version__block">
                <Text as="h3" variant="h4">
                  Argumentos de execução
                </Text>
                {savedArgsList.length ? (
                  <ol className="pw-version__args" aria-label="Argumentos de execução desta versão">
                    {savedArgsList.map((a, i) => (
                      <li key={i}>
                        <code className="pw-break">{a}</code>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <Text color="secondary">Nenhum argumento.</Text>
                )}
              </div>
            )}
          </Card>
        </details>
      </section>

      {/* 4. Pacote, publicação, autorização e execução */}
      {(uploadsHere || downloadsHere || upload.phase === 'changed' || (!art && draft)) && (
        <section className="pw-prod__section" aria-labelledby="pacote-titulo">
          <Heading level={2} id="pacote-titulo" className="pw-prod__section-title">
            Pacote
          </Heading>
          {upload.phase === 'changed' && (
            <Alert tone="warning" title="O rascunho mudou desde que você abriu esta página. Nada foi sobrescrito.">
              {!upload.fresh ? (
                'Outra aba ou pessoa alterou este rascunho e o seu envio não foi aplicado. Atualize a página para ver o pacote atual antes de decidir.'
              ) : upload.fresh.status !== 'DRAFT' ? (
                'A versão foi publicada em outra aba ou por outra pessoa, e o seu envio não foi aplicado. Para mudar o pacote, crie uma nova versão na automação.'
              ) : (
                <>
                  Outra aba ou pessoa enviou um pacote a este rascunho; o seu envio não foi aplicado. Ficou na Platform{' '}
                  <PackageBrief artifact={upload.fresh.artifact} technical={false} />. Confira em “Detalhes” e, se ainda quiser
                  trocar pelo seu arquivo, envie de novo: o próximo envio considera o pacote que ficou.
                </>
              )}
            </Alert>
          )}
          {!art && !uploadsHere && <StateView status="neutral" title="Esta versão ainda não tem pacote." />}
          {downloadsHere && (
            <DownloadPackage
              org={org}
              versionId={versionId}
              sha256={art!.sha256!}
              fileName={`${art!.packageName ?? 'pacote'}-${art!.packageVersion ?? art!.sha256!.slice(0, 12)}.zip`.replace(/[^A-Za-z0-9._-]/g, '_')}
            />
          )}

          {uploadsHere && (
            <Card variant="outlined" padding="lg">
              <Stack gap={3}>
                <Text as="h3" variant="h4">
                  {art ? 'Substituir o pacote' : 'Enviar o pacote'}
                </Text>
                <Text variant="body-sm" color="secondary">
                  O Studio gera uma pasta com o pacote. Compacte o CONTEÚDO dela num arquivo .zip (o manifest.json na raiz) e
                  envie aqui. A Platform confere o manifesto e o hash de cada arquivo; o navegador não abre nem executa o
                  pacote. O Studio não publica automaticamente.
                  {art && ' O pacote atual continua valendo até a Platform aceitar o novo; um arquivo recusado não muda nada.'}
                </Text>
                {/* campo de arquivo composto com as classes do Field da lib (o Field não é exportado e o Input da lib
                    controla `value`, o que o navegador proíbe em type=file) — encaminhado à equipe da lib */}
                <div className="nk-field">
                  <label className="nk-field__label" htmlFor="pw-pacote">
                    Arquivo .zip do pacote
                  </label>
                  <input
                    id="pw-pacote"
                    className="pw-file"
                    type="file"
                    accept=".zip,application/zip"
                    onChange={(e) => void choose(e)}
                    // com resultado desconhecido, escolher outro arquivo reabriria o envio sem a conferência
                    disabled={upload.phase === 'sending' || upload.phase === 'uncertain'}
                    aria-invalid={fileProblem ? true : undefined}
                    aria-describedby="pw-pacote-message"
                  />
                  <p id="pw-pacote-message" className={fileProblem ? 'nk-field__message nk-field__message--error' : 'nk-field__message'}>
                    {fileProblem ?? 'Até 50 MiB.'}
                  </p>
                </div>
                {file && (
                  <Text variant="body-sm">
                    {file.name} · {mib(file.size)}
                  </Text>
                )}
                {upload.phase === 'sending' && (
                  <div className="pw-upload">
                    <label htmlFor="pw-upload-progress">Enviando…</label>
                    <progress id="pw-upload-progress" max={upload.total} value={upload.sent}>
                      {Math.round((upload.sent / Math.max(upload.total, 1)) * 100)}%
                    </progress>
                    <span aria-live="polite">{Math.round((upload.sent / Math.max(upload.total, 1)) * 100)}%</span>
                    <Button size="sm" variant="ghost" onClick={() => handle.current?.abort()}>
                      Interromper
                    </Button>
                  </div>
                )}
                {upload.phase === 'done' && <Alert tone="success">Pacote recebido e conferido pela Platform.</Alert>}
                {upload.phase === 'refused' && <Alert tone="danger">{upload.text}</Alert>}
                {upload.phase === 'uncertain' && (
                  <Alert tone="warning" title="O envio foi interrompido ou ficou sem resposta.">
                    <Stack gap={2}>
                      <span>Os bytes podem ter chegado. Nada é reenviado automaticamente: confira a versão antes de decidir.</span>
                      <span>
                        <Button size="sm" variant="secondary" onClick={() => void reconcile()}>
                          Conferir a versão
                        </Button>
                      </span>
                    </Stack>
                  </Alert>
                )}
                {upload.phase === 'reconciled' && upload.arrived !== 'unknown' && (
                  <Alert tone={upload.arrived === 'yes' ? 'success' : 'info'}>
                    {upload.arrived === 'yes'
                      ? 'Conferido: a Platform tem o pacote deste arquivo (os mesmos bytes).'
                      : upload.hasPackage
                        ? 'Conferido: o pacote deste arquivo não chegou; o rascunho continua com o pacote anterior. Nada é reenviado sozinho: você pode enviar de novo.'
                        : 'Conferido: o pacote deste arquivo não chegou; o rascunho continua sem pacote. Nada é reenviado sozinho: você pode enviar de novo.'}
                  </Alert>
                )}
                {upload.phase === 'reconciled' && upload.arrived === 'unknown' && (
                  <Alert tone="warning" title="Não foi possível comparar com o arquivo escolhido.">
                    {upload.hasPackage
                      ? 'Este navegador não conseguiu conferir os bytes do arquivo. A Platform tem um pacote neste rascunho: confira o tamanho, a quantidade de arquivos e a data de recebimento em “Detalhes” antes de enviar de novo.'
                      : 'A versão ainda não tem pacote. Você pode enviar de novo.'}
                  </Alert>
                )}
                <div>
                  <Button onClick={send} disabled={!file || upload.phase === 'sending' || upload.phase === 'uncertain' || version.refreshing} loading={upload.phase === 'sending'}>
                    Enviar pacote
                  </Button>
                </div>
              </Stack>
            </Card>
          )}
        </section>
      )}

      {draft && can('automation.publish') && (
        <section className="pw-prod__section" aria-labelledby="publicar-titulo">
          <Heading level={2} id="publicar-titulo" className="pw-prod__section-title">
            Publicação
          </Heading>
          <Card variant="outlined" padding="lg">
            <Stack gap={3}>
              {publishMsg && <Alert tone={publishMsg.tone}>{publishMsg.text}</Alert>}
              <Text>
                Publicar fixa esta versão com o pacote conferido: depois disso ela não muda. Publicar não executa nada nem
                autoriza execução.
              </Text>
              <div>
                <Button disabled={!art?.sha256 || !art?.fingerprint} onClick={openPublish}>
                  Publicar versão
                </Button>
              </div>
              {!art && <Text variant="body-sm" color="secondary">Envie o pacote antes de publicar.</Text>}
            </Stack>
          </Card>
        </section>
      )}

      {!draft && (
        <LocalRunAuthorizations
          workspaceId={data.workspaceId!}
          version={{ automationVersionId: data.automationVersionId!, versionNumber: data.versionNumber, fingerprint: data.agentPackage?.fingerprint ?? art?.fingerprint }}
          canExecute={perms.status === 'ready' && perms.has('automation.execute')}
        />
      )}

      {/* EXECUCAO-REMOTA-001 (T02): solicitar a execução desta versão numa máquina habilitada */}
      {!draft && data.automationId && !remoteAvailable && (
        <RemoteUnavailableNotice detail="Esta versão não pode ser solicitada a uma máquina pela Platform." />
      )}
      {!draft && data.automationId && remoteAvailable && (
        <RemoteExecutions
          workspaceId={data.workspaceId!}
          automationId={data.automationId}
          version={{ automationVersionId: data.automationVersionId!, versionNumber: data.versionNumber }}
          canExecute={perms.status === 'ready' && perms.has('automation.execute')}
          canManage={perms.status === 'ready' && perms.has('automation.manage')}
          canReadLogs={perms.status === 'ready' && perms.has('logs.read')}
          canReconcile={area.permissions.status === 'ready' && area.permissions.data.organization.roles.includes('ORG_ADMIN')}
          externalPackage={data.artifact?.packageKind === 'EXTERNAL_PYTHON'}
        />
      )}

      <VersionDetailsDialog open={detailsOpen} onClose={() => setDetailsOpen(false)} returnFocus={detailsButton} version={data} />

      <StepUpDialog<LifecycleVersion>
        open={publishing}
        title={`Publicar a versão ${data.versionNumber ?? ''} de ${name}?`}
        guard={{ operation: 'version.publish', target: versionId }}
        confirmLabel="Publicar"
        ready={!!reviewed && comparison.status !== 'mismatch' && comparison.status !== 'malformed'}
        stepUp={orgStepUp(org)}
        action={() => publishAutomationVersion(org, versionId, { sha256: reviewed!.sha256, fingerprint: reviewed!.fingerprint })}
        onDone={() => {
          setPublishing(false);
          setPublishMsg({ tone: 'success', text: 'Versão publicada. Ela não muda mais.' });
          version.refresh();
        }}
        onClose={() => setPublishing(false)}
        refusalText={(e) => {
          if (isApiError(e, 'conflict')) {
            version.refresh();
            return 'A publicação foi recusada: o pacote mudou depois da sua conferência (ou a versão já foi publicada com outro pacote). Nada foi publicado. Feche, confira os valores atuais e decida de novo.';
          }
          return isApiError(e, 'forbidden')
            ? 'A publicação não foi permitida (permissão ou confirmação de identidade). Nada foi publicado.'
            : 'A publicação não foi concluída. Nada foi publicado.';
        }}
        uncertainText="Não foi possível confirmar a publicação. Feche e atualize a versão: repetir com os mesmos valores é seguro (a API devolve a versão já publicada), mas confira antes."
        // A1: resultado incerto -> lê a versão: publicada com o pacote conferido = concluída
        verify={async () => {
          const fresh = await getAutomationVersion(org, versionId);
          return fresh.status !== 'DRAFT' && !!fresh.publishedAt && !!reviewed && fresh.artifact?.sha256 === reviewed.sha256;
        }}
        onVerified={() => {
          setPublishing(false);
          setPublishMsg({ tone: 'success', text: 'Conferido na Platform: a versão está publicada com o pacote conferido. Ela não muda mais.' });
          version.refresh();
        }}
        onUnauthenticated={expired}
        onOutcome={(k) => k === 'uncertain' && setPublishMsg({ tone: 'warning', text: 'O resultado da publicação não foi confirmado. Atualize a versão e confira.' })}
      >
        {reviewed && (
          <PublishSummary
            automation={name}
            versionNumber={data.versionNumber}
            reviewed={reviewed}
            technical={technical}
            onToggleTechnical={() => setTechnical((t) => !t)}
            compare={compare}
            onCompare={setCompare}
            comparison={comparison}
          />
        )}
      </StepUpDialog>
    </Stack>
  );
}
