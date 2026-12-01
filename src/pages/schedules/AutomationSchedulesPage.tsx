import { useState } from 'react';
import { useParams } from 'react-router';
import { Alert, Badge, Button, Card, DescriptionList, LoadMore, Stack, StateView, Table, Text, type TableColumn } from 'nekkora-lib';
import { hasReason } from '../../api/http';
import {
  deleteSchedule,
  listAutomationSchedules,
  listScheduleEvents,
  listScheduleOccurrences,
  pauseSchedule,
  resumeSchedule,
  takeScheduleResponsibility,
  type Schedule,
  type ScheduleEvent,
  type ScheduleOccurrence,
} from '../../api/schedules';
import { useSession } from '../../area/session';
import { orgPath } from '../../auth/organization';
import { StepUpDialog } from '../../components/StepUpDialog';
import { useResource } from '../../hooks/useResource';
import { accessRefusal, orgStepUp } from '../access/shared';
import { ATTEMPT_STATE } from '../agents/RemoteExecutions';
import { DateTimeText, LoadErrorState, PageHeader, RouteLink, useExpiresOn } from '../product/shared';
import { ScheduleForm } from './ScheduleForm';
import { CANNOT_CREATE, ENVIRONMENT_LABEL, occurrenceReason, occurrenceText, PAUSE_REASON, recurrenceSummary, SCHEDULE_TEXT, STATE_LABEL } from './text';
import './schedules.css';

type Act = 'pause' | 'resume' | 'take' | 'delete';

const ACT: Record<Act, { title: (s: Schedule) => string; confirm: string; tone?: 'danger'; done: string }> = {
  pause: { title: (s) => `Pausar o agendamento "${s.name}"?`, confirm: 'Pausar', done: 'Agendamento pausado. Nenhuma solicitação nova será criada.' },
  resume: { title: (s) => `Reativar o agendamento "${s.name}"?`, confirm: 'Reativar', done: 'Agendamento reativado. A próxima ocorrência é a futura.' },
  take: { title: (s) => `Assumir a responsabilidade pelo agendamento "${s.name}"?`, confirm: 'Assumir a responsabilidade', done: 'Você agora é o responsável por este agendamento.' },
  delete: { title: (s) => `Excluir o agendamento "${s.name}"?`, confirm: 'Excluir', tone: 'danger', done: 'Agendamento excluído. O histórico continua disponível.' },
};

const EVENT_LABEL: Record<string, string> = {
  CREATED: 'Criado',
  EDITED: 'Editado',
  PAUSED: 'Pausado',
  RESUMED: 'Reativado',
  DELETED: 'Excluído',
  RESPONSIBILITY_TAKEN: 'Responsabilidade assumida',
  AUTO_PAUSED: 'Pausado automaticamente',
  ENDED: 'Encerrado',
};

/** AGENDAMENTO-001 (2.2) — os agendamentos de uma automação, as ações e o histórico das ocorrências. */
export function AutomationSchedulesPage() {
  const { org, expired } = useSession();
  const { automationId = '' } = useParams();
  const data = useResource(() => listAutomationSchedules(org, automationId), [org, automationId]);
  useExpiresOn(data.status === 'error' ? data.error : null);
  const [form, setForm] = useState<{ editing: Schedule | null } | null>(null);
  const [act, setAct] = useState<{ kind: Act; schedule: Schedule } | null>(null);
  const [notice, setNotice] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  const [history, setHistory] = useState<string | null>(null);

  if (data.status === 'loading') return <StateView status="loading" title="Carregando agendamentos…" />;
  if (data.status === 'error') return <LoadErrorState page error={data.error} onRetry={data.refresh} />;
  const a = data.data;
  const canCreate = a.canManage && a.cannotCreate.length === 0;

  return (
    <Stack gap={5}>
      <PageHeader
        title={`Agendamentos de ${a.automationName}`}
        subtitle={`Ambiente de trabalho: ${a.workspaceName}`}
        back={{ to: orgPath.schedules(org), label: 'Agendamentos' }}
        onRefresh={data.refresh}
        refreshing={data.refreshing}
        actions={
          a.canManage ? (
            <Button size="sm" leftIcon="plus" disabled={!canCreate} onClick={() => setForm({ editing: null })}>
              Criar agendamento
            </Button>
          ) : undefined
        }
      />
      {a.canManage && a.cannotCreate.length > 0 && (
        <Alert tone="warning" title="Ainda não é possível criar um agendamento">
          {a.cannotCreate.map((c) => CANNOT_CREATE[c]).join(' ')} Resolva pela página da automação ou de Máquinas.
        </Alert>
      )}
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {a.items.length === 0 ? (
        <StateView status="neutral" title="Esta automação ainda não tem agendamento." description={a.canManage ? 'Use "Criar agendamento".' : undefined} />
      ) : (
        a.items.map((s) => (
          <Card key={s.scheduleId}>
            <Stack gap={3}>
              <Stack gap={1}>
                <Text as="h2" variant="h3">
                  {s.name}{' '}
                  <Badge tone={STATE_LABEL[s.state].tone}>{s.state === 'PAUSED' && s.pauseReason ? PAUSE_REASON[s.pauseReason] : STATE_LABEL[s.state].label}</Badge>
                </Text>
                <Text>{recurrenceSummary(s.configuration)}</Text>
              </Stack>
              <DescriptionList
                items={[
                  { term: 'Máquina', description: s.configuration.agentName },
                  { term: 'Versão', description: `Versão ${s.configuration.versionNumber}` },
                  { term: 'Ambiente Python', description: `${ENVIRONMENT_LABEL[s.configuration.environmentMode]} · Python ${s.configuration.pythonVersion}` },
                  { term: 'Próxima ocorrência', description: s.nextOccurrence ? occurrenceText(s.nextOccurrence) : 'Nenhuma prevista' },
                  {
                    term: 'Responsável',
                    description: `${s.responsible.displayName}${s.responsible.authorized ? '' : ' — sem autorização no ambiente de trabalho'}`,
                  },
                ]}
              />
              {!s.responsible.authorized && s.state !== 'DELETED' && (
                <Alert tone="warning">
                  O responsável não tem mais autorização. Outra pessoa autorizada precisa assumir a responsabilidade e reativar o agendamento.
                </Alert>
              )}
              {s.review.length > 0 && (
                <Alert tone="warning" title="Revisão necessária">
                  {s.review.includes('PYTHON_CHANGED') && 'O Python escolhido para esta máquina mudou desde que o agendamento foi salvo. '}
                  {s.review.includes('ACCEPTANCE_CHANGED') && 'O aceite do ambiente por execução mudou desde que o agendamento foi salvo. '}
                  Edite e salve o agendamento para revisar; nada é adotado sozinho.
                </Alert>
              )}
              {s.canManage && (
                <Stack direction="row" gap={2} wrap>
                  <Button size="sm" variant="secondary" onClick={() => setForm({ editing: s })}>
                    Editar
                  </Button>
                  {s.state === 'ACTIVE' && (
                    <Button size="sm" variant="secondary" onClick={() => setAct({ kind: 'pause', schedule: s })}>
                      Pausar
                    </Button>
                  )}
                  {(s.state === 'PAUSED' || s.state === 'ENDED') && (
                    <Button size="sm" variant="secondary" onClick={() => setAct({ kind: 'resume', schedule: s })}>
                      Reativar
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => setAct({ kind: 'take', schedule: s })}>
                    Assumir a responsabilidade
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => setAct({ kind: 'delete', schedule: s })}>
                    Excluir
                  </Button>
                </Stack>
              )}
              <Button size="sm" variant="ghost" aria-expanded={history === s.scheduleId} onClick={() => setHistory(history === s.scheduleId ? null : s.scheduleId)}>
                {history === s.scheduleId ? 'Ocultar o histórico' : 'Ver o histórico das ocorrências'}
              </Button>
              {history === s.scheduleId && <ScheduleHistory org={org} schedule={s} />}
            </Stack>
          </Card>
        ))
      )}
      {form && (
        <ScheduleForm
          org={org}
          automationId={a.automationId}
          workspaceId={a.workspaceId}
          editing={form.editing}
          open
          onDone={() => {
            setNotice({ tone: 'success', text: form.editing ? 'Agendamento salvo. As alterações valem para as próximas ocorrências.' : 'Agendamento criado.' });
            setForm(null);
            data.refresh();
          }}
          onClose={() => setForm(null)}
          onUnauthenticated={expired}
          onUncertain={() => setNotice({ tone: 'warning', text: 'Não foi possível confirmar se o agendamento foi salvo. Atualize a página e confira antes de tentar de novo.' })}
        />
      )}
      {act && (
        <StepUpDialog<Schedule | void>
          open
          title={ACT[act.kind].title(act.schedule)}
          confirmLabel={ACT[act.kind].confirm}
          tone={ACT[act.kind].tone}
          guard={{ operation: `schedule.${act.kind}`, target: act.schedule.scheduleId }}
          stepUp={orgStepUp(org)}
          action={() =>
            act.kind === 'pause'
              ? pauseSchedule(org, act.schedule.scheduleId)
              : act.kind === 'resume'
                ? resumeSchedule(org, act.schedule.scheduleId)
                : act.kind === 'take'
                  ? takeScheduleResponsibility(org, act.schedule.scheduleId)
                  : deleteSchedule(org, act.schedule.scheduleId)
          }
          onDone={() => {
            setNotice({ tone: 'success', text: ACT[act.kind].done });
            setAct(null);
            data.refresh();
          }}
          onClose={() => setAct(null)}
          refusalText={(e) =>
            hasReason(e, 'conflict', 'schedule_not_activatable')
              ? 'O agendamento não pode ser reativado agora: falta autorização, o responsável não tem mais acesso, ou o Python ou o aceite mudou. Edite o agendamento para ver o que falta. Nada foi alterado.'
              : accessRefusal(e, { forbidden: 'Você não tem permissão para gerenciar agendamentos neste ambiente de trabalho.' })
          }
          uncertainText="Não foi possível confirmar o resultado. Atualize a página e confira antes de repetir."
          onUnauthenticated={expired}
          onOutcome={(k) => k === 'uncertain' && setNotice({ tone: 'warning', text: 'Não foi possível confirmar o resultado. Atualize a página e confira.' })}
        >
          {act.kind === 'pause' && <Text>Nenhuma solicitação nova é criada depois da confirmação. {SCHEDULE_TEXT.NOT_CANCELLED}</Text>}
          {act.kind === 'delete' && <Text>Nenhuma ocorrência futura é criada; o histórico continua disponível. {SCHEDULE_TEXT.NOT_CANCELLED}</Text>}
          {act.kind === 'take' && <Text>{SCHEDULE_TEXT.TAKE} Isso não reativa o agendamento.</Text>}
          {act.kind === 'resume' && <Text>A configuração é conferida de novo. A próxima ocorrência é a futura; nada do que passou é recuperado.</Text>}
        </StepUpDialog>
      )}
    </Stack>
  );
}

/** O histórico das ocorrências (mais recentes primeiro) e a trilha do agendamento. */
function ScheduleHistory({ org, schedule }: { org: string; schedule: Schedule }) {
  const [pages, setPages] = useState<ScheduleOccurrence[][]>([]);
  const [next, setNext] = useState<string | null | undefined>(undefined);
  const first = useResource(() => listScheduleOccurrences(org, schedule.scheduleId), [org, schedule.scheduleId]);
  const events = useResource(() => listScheduleEvents(org, schedule.scheduleId), [org, schedule.scheduleId]);
  const [loadingMore, setLoadingMore] = useState(false);
  if (first.status === 'loading') return <StateView status="loading" title="Carregando o histórico…" />;
  if (first.status === 'error') return <LoadErrorState error={first.error} onRetry={first.refresh} />;
  const items = [...first.data.items, ...pages.flat()];
  const cursor = next === undefined ? first.data.nextBefore : next;

  const columns: TableColumn<ScheduleOccurrence>[] = [
    { key: 'previsto', header: 'Horário previsto', render: (o) => occurrenceText({ at: o.scheduledFor, timeZone: o.timeZone }) },
    { key: 'processado', header: 'Processamento', render: (o) => <DateTimeText iso={o.processedAt} /> },
    {
      key: 'situacao',
      header: 'Situação',
      render: (o) =>
        o.outcome === 'REQUESTED' ? (
          <span>
            Solicitação criada
            {o.execution && (
              <>
                {' · '}
                <Badge tone={ATTEMPT_STATE[o.execution.state].tone}>{ATTEMPT_STATE[o.execution.state].label}</Badge>
              </>
            )}
          </span>
        ) : (
          'Não iniciada'
        ),
    },
    { key: 'motivo', header: 'Motivo', render: (o) => occurrenceReason(o.reason) || '—' },
    {
      key: 'execucao',
      header: 'Execução',
      render: (o) => (o.execution ? <RouteLink to={orgPath.remoteExecution(org, o.execution.remoteExecutionId)}>Abrir a execução</RouteLink> : '—'),
    },
    { key: 'configuracao', header: 'Configuração', render: (o) => `Versão ${o.versionNumber} · ${o.agentName} · ${ENVIRONMENT_LABEL[o.environmentMode]}` },
  ];
  const eventColumns: TableColumn<ScheduleEvent>[] = [
    { key: 'quando', header: 'Quando', render: (e) => <DateTimeText iso={e.at} /> },
    { key: 'ato', header: 'Ato', render: (e) => EVENT_LABEL[e.act] ?? e.act },
    { key: 'quem', header: 'Quem', render: (e) => e.actorName ?? 'Agendador (automático)' },
    { key: 'motivo', header: 'Detalhe', render: (e) => (typeof e.details.reason === 'string' ? occurrenceReason(e.details.reason) : '—') },
  ];
  return (
    <Stack gap={3}>
      {items.length === 0 ? (
        <Text color="secondary">Nenhuma ocorrência tratada ainda.</Text>
      ) : (
        <div className="pw-prod__scroll" role="region" aria-label={`Histórico de ${schedule.name}`} tabIndex={0}>
          <Table columns={columns} data={items} rowKey="occurrenceId" size="sm" caption="Ocorrências, das mais recentes para as mais antigas. Solicitação criada não é execução concluída: o andamento é o da execução." />
        </div>
      )}
      {cursor && (
        <LoadMore
          hasMore
          count={items.length}
          itemLabel="ocorrências"
          loading={loadingMore}
          onLoadMore={() => {
            setLoadingMore(true);
            listScheduleOccurrences(org, schedule.scheduleId, cursor).then(
              (p) => {
                setPages((x) => [...x, p.items]);
                setNext(p.nextBefore);
                setLoadingMore(false);
              },
              () => setLoadingMore(false),
            );
          }}
        />
      )}
      {events.status === 'ready' && events.data.items.length > 0 && (
        <div className="pw-prod__scroll" role="region" aria-label={`Atos de ${schedule.name}`} tabIndex={0}>
          <Table columns={eventColumns} data={events.data.items} rowKey="eventId" size="sm" caption="Atos do agendamento (auditoria)." />
        </div>
      )}
    </Stack>
  );
}
