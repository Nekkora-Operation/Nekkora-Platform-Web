import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Link as RouterLink } from 'react-router';
import { Alert, Badge, Button, DescriptionList, Dialog, Heading, Link, StateView, Stack, Text } from 'nekkora-lib';
import { listLocalRunAuthorizations, listWorkers, revokeLocalRunAuthorization, type LocalRunAuthorization, type Worker } from '../../api/agents';
import { isApiError } from '../../api/http';
import type { Automation } from '../../api/v1';
import { useInternalArea } from '../../area/InternalShell';
import { useSession } from '../../area/session';
import { orgPath } from '../../auth/organization';
import { StepUpDialog } from '../../components/StepUpDialog';
import { accessRefusal } from '../access/shared';
import { DateTimeText, errorText, ResourceStatusBadge, RouteLink } from './shared';

/**
 * AUTOMACAO-UI-001 — "Detalhes da automação": o cadastro que saiu do conteúdo principal da página e, numa seção secundária,
 * o monitoramento de Python externo (orientação, identificador para o comando vincular do Agent e as autorizações de
 * monitoramento, com "Revogar" para quem pode executar). As autorizações só são lidas com o diálogo aberto.
 *
 * Revogar fecha este diálogo e abre a confirmação reforçada (um diálogo por vez); ao terminar, o foco volta a "Detalhes".
 */

const short = (v: string | undefined) => (v ? `${v.slice(0, 8)}…` : '—');

function stateOf(a: LocalRunAuthorization): { label: string; tone: 'success' | 'neutral' | 'warning' } {
  if (a.revokedAt) return { label: 'Revogada', tone: 'neutral' };
  if (a.validUntil && new Date(a.validUntil).getTime() <= Date.now()) return { label: 'Vencida', tone: 'warning' };
  return { label: 'Vigente', tone: 'success' };
}

type List = { status: 'loading' } | { status: 'ready'; items: LocalRunAuthorization[] } | { status: 'error'; error: unknown };

/** As autorizações de monitoramento DESTA automação (Python externo monitorado), lidas quando o diálogo abre. */
function useMonitoringAuthorizations(open: boolean, workspaceId: string, automationId: string, reload: number) {
  const { org, expired } = useSession();
  const [list, setList] = useState<List>({ status: 'loading' });
  const [workers, setWorkers] = useState<Worker[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    const gen = ++generation.current;
    if (!open) return;
    setList({ status: 'loading' });
    listLocalRunAuthorizations(org, workspaceId)
      .then((d) => {
        if (gen !== generation.current) return;
        setList({ status: 'ready', items: d.items.filter((a) => a.sourceKind === 'EXTERNAL_MONITORED' && a.automationId === automationId) });
      })
      .catch((e) => {
        if (gen !== generation.current) return;
        if (isApiError(e, 'unauthenticated')) return expired();
        setList({ status: 'error', error: e });
      });
    return () => {
      generation.current++;
    };
  }, [open, org, workspaceId, automationId, reload, attempt, expired]);

  // nomes das máquinas só quando há autorização na lista (e só com worker.manage; sem ela, o identificador curto)
  const needsWorkers = open && list.status === 'ready' && list.items.length > 0;
  useEffect(() => {
    if (!needsWorkers) return;
    let alive = true;
    listWorkers(org).then(
      (w) => alive && setWorkers(w.items),
      () => alive && setWorkers(null),
    );
    return () => {
      alive = false;
    };
  }, [org, needsWorkers]);

  const workerName = (id?: string) => workers?.find((w) => w.workerId === id)?.name ?? short(id);
  return { list, workerName, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}

function CopyIdentifier({ value }: { value: string }) {
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  return (
    <Stack gap={2}>
      <div className="pw-auto-det__id">
        <code className="pw-hash" id="automacao-identificador">
          {value}
        </code>
        <Button
          size="sm"
          variant="secondary"
          leftIcon="copy"
          aria-describedby="automacao-identificador"
          onClick={() =>
            navigator.clipboard.writeText(value).then(
              () => setCopied('ok'),
              () => setCopied('fail'),
            )
          }
        >
          Copiar identificador
        </Button>
      </div>
      <Text variant="body-sm" color="secondary" role="status">
        {copied === 'ok' ? 'Identificador copiado.' : copied === 'fail' ? 'Não foi possível copiar automaticamente. Selecione o identificador e copie manualmente.' : ''}
      </Text>
    </Stack>
  );
}

export function AutomationDetailsDialog({
  open,
  onClose,
  returnFocus,
  automation: a,
  workspaceName,
  canExecute,
  onReopen,
}: {
  open: boolean;
  onClose: () => void;
  /** Reabre este diálogo (depois de revogar, para mostrar o resultado e a lista atualizada). */
  onReopen: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
  automation: Automation;
  workspaceName: string | undefined;
  canExecute: boolean;
}) {
  const { org, expired } = useSession();
  const { permissions } = useInternalArea();
  const canOpenLicenses = permissions.status === 'ready' && permissions.data.organization.permissions.includes('org.manage');
  const [reload, setReload] = useState(0);
  const [revoking, setRevoking] = useState<LocalRunAuthorization | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { list, workerName, retry } = useMonitoringAuthorizations(open, a.workspaceId, a.automationId, reload);

  return (
    <>
      <Dialog open={open} title="Detalhes da automação" onClose={onClose} returnFocus={returnFocus} size="lg">
        <Stack gap={6}>
          <DescriptionList
            items={[
              { key: 'estado', term: 'Estado', description: <ResourceStatusBadge status={a.status} /> },
              { key: 'descricao', term: 'Descrição', description: a.description, wide: true },
              {
                key: 'workspace',
                term: 'Ambiente de trabalho',
                description: (
                  <Link as={RouterLink} to={orgPath.workspace(org, a.workspaceId)}>
                    {workspaceName ?? 'Abrir ambiente de trabalho'}
                  </Link>
                ),
              },
              {
                key: 'publicada',
                term: 'Última versão publicada',
                description: a.latestPublishedVersion ? (
                  <>
                    <RouteLink to={orgPath.version(org, a.latestPublishedVersion.automationVersionId)}>versão {a.latestPublishedVersion.versionNumber}</RouteLink>,
                    em <DateTimeText iso={a.latestPublishedVersion.publishedAt} />
                  </>
                ) : (
                  'Nenhuma versão publicada'
                ),
              },
              { key: 'criada', term: 'Criada em', description: <DateTimeText iso={a.createdAt} /> },
              { key: 'atualizada', term: 'Atualizada em', description: <DateTimeText iso={a.updatedAt} /> },
            ]}
          />

          <section className="pw-auto-det__monitoring" aria-labelledby="monitoramento-titulo">
            <Stack gap={3}>
              <Heading level={3} id="monitoramento-titulo" className="pw-auto-det__title">
                Monitoramento externo
              </Heading>
              <Text variant="body-sm" color="secondary">
                Para acompanhar na Platform um script Python que roda fora dela (pelo agendador do computador), vincule o script a esta automação com o
                comando vincular do Nekkora Agent, usando o identificador abaixo. O monitoramento é liberado pela ativação da automação, em Administração ›
                Licenças e automações.{' '}
                {canOpenLicenses && <RouteLink to={orgPath.licenses(org)}>Abrir Licenças e automações</RouteLink>}
              </Text>
              <CopyIdentifier value={a.automationId} />
              {notice && <Alert tone="success">{notice}</Alert>}
              <Heading level={4} className="pw-auto-det__subtitle">
                Autorizações de monitoramento
              </Heading>
              {list.status === 'loading' ? (
                <StateView status="loading" title="Carregando autorizações…" />
              ) : list.status === 'error' ? (
                <Alert
                  tone="warning"
                  title="Não foi possível carregar as autorizações de monitoramento."
                  action={
                    <Button size="sm" variant="secondary" onClick={retry}>
                      Tentar novamente
                    </Button>
                  }
                >
                  {errorText(list.error).title}
                </Alert>
              ) : list.items.length === 0 ? (
                <Text variant="body-sm">Esta automação ainda não tem monitoramento autorizado.</Text>
              ) : (
                <ul className="pw-auto-det__auths" aria-label="Autorizações de monitoramento">
                  {list.items.map((x) => (
                    <li key={x.authorizationId}>
                      <span className="pw-auto-det__auth-text">
                        <Badge tone={stateOf(x).tone}>{stateOf(x).label}</Badge> Máquina {workerName(x.workerId)} · vale até <DateTimeText iso={x.validUntil} />
                      </span>
                      {canExecute && stateOf(x).label === 'Vigente' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Revogar o monitoramento na máquina ${workerName(x.workerId)}`}
                          onClick={() => {
                            setNotice(null);
                            setRevoking(x);
                            onClose();
                          }}
                        >
                          Revogar
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Stack>
          </section>
        </Stack>
      </Dialog>

      <StepUpDialog
        open={!!revoking}
        title="Revogar esta autorização?"
        guard={{ operation: 'local-run.revoke', target: revoking?.authorizationId }}
        confirmLabel="Revogar autorização"
        tone="danger"
        returnFocus={returnFocus}
        action={() => revokeLocalRunAuthorization(org, a.workspaceId, revoking!.authorizationId!)}
        onDone={() => {
          setRevoking(null);
          setNotice('Autorização revogada. Uma máquina desconectada só vê a revogação na próxima conexão; execuções já registradas continuam como fatos.');
          setReload((n) => n + 1);
          onReopen();
        }}
        onClose={() => setRevoking(null)}
        refusalText={(e) => accessRefusal(e)}
        uncertainText="Não foi possível confirmar a revogação. Abra os detalhes e confira a lista."
        onUnauthenticated={expired}
      >
        <Text>Uma máquina desconectada só vê a revogação na próxima conexão. Execuções já registradas continuam como fatos aceitos.</Text>
      </StepUpDialog>
    </>
  );
}
