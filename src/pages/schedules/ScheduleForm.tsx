import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Input, RadioGroup, Select, Stack, Text } from 'nekkora-lib';
import { hasReason } from '../../api/http';
import { listAutomationVersions } from '../../api/product';
import { listRemoteExecutionCandidates, type RemoteCandidate } from '../../api/remoteExecutions';
import {
  createSchedule,
  previewSchedule,
  updateSchedule,
  type Schedule,
  type ScheduleInput,
  type SchedulePreview,
  type ScheduleProblem,
  type ScheduleWeekday,
} from '../../api/schedules';
import type { AutomationVersion } from '../../api/v1';
import { StepUpDialog } from '../../components/StepUpDialog';
import { accessRefusal, orgStepUp } from '../access/shared';
import { EnvironmentModeChoice, useManagedEnvironmentAvailable } from '../agents/ManagedEnvironment';
import { MISSING } from '../agents/RemoteExecutions';
import { WeekdayPicker } from './WeekdayPicker';
import {
  browserZone,
  ENVIRONMENT_LABEL,
  occurrenceText,
  problemText,
  RECURRENCE_LABEL,
  recurrenceSummary,
  SCHEDULE_TEXT,
  timeZones,
  zoneLabel,
  type Recurrence,
} from './text';

type Draft = {
  name: string;
  automationVersionId: string;
  agentId: string;
  environmentMode: 'PREPARED' | 'MANAGED';
  recurrence: Recurrence;
  date: string;
  weekdays: ScheduleWeekday[];
  time: string;
  timeZone: string;
  active: boolean;
};

const fromSchedule = (s: Schedule): Draft => ({
  name: s.name,
  automationVersionId: s.configuration.automationVersionId,
  agentId: s.configuration.agentId,
  environmentMode: s.configuration.environmentMode,
  recurrence: s.configuration.recurrence,
  date: s.configuration.date ?? '',
  weekdays: [...(s.configuration.weekdays ?? [])],
  time: s.configuration.time,
  // o fuso SALVO no agendamento: abrir em outro navegador nao o altera (D6)
  timeZone: s.configuration.timeZone,
  active: s.state === 'ACTIVE',
});

const empty = (): Draft => ({
  name: '',
  automationVersionId: '',
  agentId: '',
  environmentMode: 'PREPARED',
  recurrence: 'WEEKLY',
  date: '',
  weekdays: [],
  time: '',
  timeZone: browserZone(),
  active: true,
});

function input(d: Draft, editing: Schedule | null): ScheduleInput {
  return {
    name: d.name.trim(),
    automationVersionId: d.automationVersionId || undefined,
    agentId: d.agentId || undefined,
    environmentMode: d.environmentMode,
    recurrence: d.recurrence,
    date: d.recurrence === 'ONCE' ? d.date || null : null,
    weekdays: d.recurrence === 'WEEKLY' ? d.weekdays : null,
    time: d.time,
    timeZone: d.timeZone,
    ...(editing ? { expectedRevision: editing.configuration.revision } : { active: d.active }),
  };
}

/**
 * AGENDAMENTO-001 (2.3–2.5) — criar ou editar um agendamento, dentro da confirmação de identidade (D4). A prévia é da API (ela
 * valida e calcula a próxima ocorrência); sem prévia válida e atual, não há como confirmar. Os campos ficam como estão em
 * qualquer recusa; resultado incerto não é reenviado (o diálogo bloqueia e pede para conferir a lista).
 *
 * Reutiliza a execução manual: a lista de máquinas é a mesma (`listRemoteExecutionCandidates`, com os mesmos textos do que
 * falta) e a escolha do ambiente é o mesmo controle (`EnvironmentModeChoice`). Nada é instalado nem autorizado aqui.
 */
export function ScheduleForm({
  org,
  automationId,
  workspaceId,
  editing,
  open,
  onDone,
  onClose,
  onUnauthenticated,
  onUncertain,
}: {
  org: string;
  automationId: string;
  workspaceId: string;
  editing: Schedule | null;
  open: boolean;
  onDone: (s: Schedule) => void;
  onClose: () => void;
  onUnauthenticated: () => void;
  onUncertain: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => (editing ? fromSchedule(editing) : empty()));
  const [versions, setVersions] = useState<AutomationVersion[] | null>(null);
  const [candidates, setCandidates] = useState<RemoteCandidate[] | null>(null);
  const [preview, setPreview] = useState<{ key: string; data: SchedulePreview } | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const managedAvailable = useManagedEnvironmentAvailable();
  const zones = useMemo(() => timeZones(), []);
  const set = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));

  // reabrir o diálogo recomeça do agendamento (ou vazio); enquanto aberto, nada é descartado
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    const key = open ? (editing?.scheduleId ?? 'novo') : null;
    if (key && openedFor.current !== key) setDraft(editing ? fromSchedule(editing) : empty());
    openedFor.current = key;
  }, [open, editing]);

  // as versões publicadas da automação (a mais recente primeiro); o agendamento aponta para UMA delas, fixa
  useEffect(() => {
    if (!open) return;
    let alive = true;
    listAutomationVersions(org, automationId, { limit: 100 }).then(
      (p) => alive && setVersions(p.items.filter((v) => v.status === 'published').sort((a, b) => b.versionNumber - a.versionNumber)),
      () => alive && setVersions([]),
    );
    return () => {
      alive = false;
    };
  }, [open, org, automationId]);

  // as máquinas: a MESMA lista da solicitação manual, para a versão escolhida
  useEffect(() => {
    if (!open || !draft.automationVersionId) {
      setCandidates(null);
      return;
    }
    let alive = true;
    listRemoteExecutionCandidates(org, workspaceId, draft.automationVersionId).then(
      (r) => alive && setCandidates(r.items),
      () => alive && setCandidates([]),
    );
    return () => {
      alive = false;
    };
  }, [open, org, workspaceId, draft.automationVersionId]);

  // a prévia da API, a cada mudança (com uma pequena espera); respostas atrasadas de outra configuração são descartadas
  const body = input(draft, editing);
  const key = JSON.stringify(body);
  const generation = useRef(0);
  useEffect(() => {
    if (!open) return;
    const gen = ++generation.current;
    const t = window.setTimeout(() => {
      previewSchedule(org, automationId, body).then(
        (data) => {
          if (gen === generation.current) {
            setPreview({ key, data });
            setPreviewError(false);
          }
        },
        () => {
          if (gen === generation.current) setPreviewError(true);
        },
      );
    }, 400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, org, automationId, key]);

  const current = preview && preview.key === key ? preview.data : null;
  const problems = current?.problems ?? [];
  const err = (...fields: ScheduleProblem['field'][]) => {
    const p = problems.find((x) => fields.includes(x.field));
    return p ? problemText(p) : undefined;
  };
  const candidate = candidates?.find((c) => c.agentId === draft.agentId) ?? null;
  const offersManaged = managedAvailable && !!candidate?.managedEnvironment?.compatible;
  const version = versions?.find((v) => v.automationVersionId === draft.automationVersionId);

  return (
    <StepUpDialog<Schedule>
      open={open}
      size="lg"
      title={editing ? `Editar o agendamento "${editing.name}"` : 'Criar agendamento'}
      guard={{ operation: editing ? 'schedule.update' : 'schedule.create', target: editing?.scheduleId ?? automationId }}
      confirmLabel={editing ? 'Salvar alterações' : 'Criar agendamento'}
      ready={!!current?.valid}
      stepUp={orgStepUp(org)}
      action={() => (editing ? updateSchedule(org, editing.scheduleId, body) : createSchedule(org, automationId, body))}
      onDone={onDone}
      onClose={onClose}
      refusalText={(e) =>
        hasReason(e, 'conflict', 'schedule_changed')
          ? 'Outra pessoa alterou este agendamento enquanto você editava. Nada foi gravado. Feche, atualize a página e confira antes de salvar de novo.'
          : hasReason(e, 'invalid_request', 'schedule_invalid')
            ? 'A configuração mudou de condição e não pôde ser salva. Nada foi gravado. Confira os avisos nos campos.'
            : accessRefusal(e, { forbidden: 'Você não tem permissão para gerenciar agendamentos neste ambiente de trabalho.' })
      }
      uncertainText="Não foi possível confirmar se o agendamento foi salvo. Feche e atualize a lista antes de tentar de novo."
      onUnauthenticated={onUnauthenticated}
      onOutcome={(k) => k === 'uncertain' && onUncertain()}
    >
      <Stack gap={4}>
        <Input label="Nome" required fullWidth maxLength={80} value={draft.name} onChange={(e) => set({ name: e.target.value })} error={err('name')} hint="Uma identificação para você reconhecer o agendamento." />
        <Select
          label="Versão"
          required
          fullWidth
          value={draft.automationVersionId}
          onChange={(e) => set({ automationVersionId: e.target.value, agentId: '' })}
          disabled={versions === null}
          hint={versions === null ? 'Carregando as versões…' : 'Uma versão publicada específica. Publicar outra versão não muda este agendamento.'}
          error={err('automationVersionId')}
          options={[{ value: '', label: 'Escolha a versão' }, ...(versions ?? []).map((v) => ({ value: v.automationVersionId, label: `Versão ${v.versionNumber}` }))]}
        />
        <Select
          label="Máquina"
          required
          fullWidth
          value={draft.agentId}
          onChange={(e) => set({ agentId: e.target.value, environmentMode: 'PREPARED' })}
          disabled={!draft.automationVersionId || candidates === null}
          hint={
            !draft.automationVersionId
              ? 'Escolha a versão primeiro.'
              : candidates === null
                ? 'Carregando as máquinas…'
                : candidates.length === 0
                  ? 'Nenhuma máquina habilitada para execução remota neste ambiente de trabalho.'
                  : 'As máquinas habilitadas deste ambiente de trabalho, como na solicitação manual.'
          }
          error={err('agentId')}
          options={[{ value: '', label: 'Escolha a máquina' }, ...(candidates ?? []).map((c) => ({ value: c.agentId, label: `${c.agentName} (${c.workerName})` }))]}
        />
        {candidate && candidate.missing.length > 0 && (
          <Alert tone="warning" title="O que esta máquina informa agora">
            <ul>
              {candidate.missing.map((m) => (
                <li key={m}>{MISSING[m] ?? m}</li>
              ))}
            </ul>
          </Alert>
        )}
        {offersManaged ? (
          <EnvironmentModeChoice legend="Ambiente Python" value={draft.environmentMode} onChange={(m) => set({ environmentMode: m })} />
        ) : (
          <Text variant="body-sm">
            <strong>Ambiente Python:</strong> {ENVIRONMENT_LABEL.PREPARED}
          </Text>
        )}
        {err('environmentMode', 'python') && <Alert tone="warning">{err('environmentMode', 'python')}</Alert>}
        <Text variant="body-sm" color="secondary">
          {candidate?.python ? `Python ${candidate.python.pythonVersion}. ` : ''}
          {SCHEDULE_TEXT.PYTHON_NOTE}
        </Text>
        <Select
          label="Recorrência"
          required
          fullWidth
          value={draft.recurrence}
          onChange={(e) => set({ recurrence: e.target.value as Recurrence })}
          options={(Object.keys(RECURRENCE_LABEL) as Recurrence[]).map((r) => ({ value: r, label: RECURRENCE_LABEL[r] }))}
          error={err('recurrence')}
        />
        {draft.recurrence === 'ONCE' && (
          <Input label="Data" type="date" required fullWidth value={draft.date} onChange={(e) => set({ date: e.target.value })} error={err('date')} />
        )}
        {draft.recurrence === 'WEEKLY' && <WeekdayPicker value={draft.weekdays} onChange={(weekdays) => set({ weekdays })} error={err('weekdays')} />}
        <Input label="Horário" type="time" required fullWidth value={draft.time} onChange={(e) => set({ time: e.target.value })} error={err('time')} hint="Hora e minuto, no fuso abaixo." />
        <Select
          label="Fuso horário"
          required
          fullWidth
          value={draft.timeZone}
          onChange={(e) => set({ timeZone: e.target.value })}
          hint={editing ? 'O fuso salvo neste agendamento.' : 'Sugerido pelo seu navegador; confira antes de salvar.'}
          error={err('timeZone')}
          options={(zones.includes(draft.timeZone) ? zones : [draft.timeZone, ...zones]).map((z) => ({ value: z, label: zoneLabel(z) }))}
        />
        {!editing && (
          <RadioGroup
            legend="Situação inicial"
            value={draft.active ? 'ACTIVE' : 'PAUSED'}
            onChange={(v) => set({ active: v === 'ACTIVE' })}
            options={[
              { value: 'ACTIVE', label: 'Ativo', description: 'A primeira ocorrência é o próximo horário futuro.' },
              { value: 'PAUSED', label: 'Pausado', description: 'Nada é solicitado até alguém reativar.' },
            ]}
          />
        )}
        <section className="pw-schedule__summary" aria-label="Resumo do agendamento" aria-live="polite">
          {previewError ? (
            <Text>Não foi possível calcular a próxima ocorrência agora. Nada pode ser salvo sem ela; tente de novo em instantes.</Text>
          ) : !current ? (
            <Text>Calculando a próxima ocorrência…</Text>
          ) : (
            <>
              {draft.time && (draft.recurrence !== 'WEEKLY' || draft.weekdays.length > 0) && (draft.recurrence !== 'ONCE' || draft.date) && (
                <p>
                  <strong>{recurrenceSummary({ ...draft })}</strong>
                </p>
              )}
              <p>
                {[version ? `Versão ${version.versionNumber}` : null, candidate?.agentName ?? null, ENVIRONMENT_LABEL[draft.environmentMode]].filter(Boolean).join(' · ')}
                .
              </p>
              <p>
                {current.nextOccurrence ? (
                  <>
                    Próxima ocorrência: <strong>{occurrenceText(current.nextOccurrence)}</strong>.
                  </>
                ) : current.valid ? null : (
                  'Próxima ocorrência: não calculada (veja os avisos nos campos).'
                )}
              </p>
              {!current.valid && <p>Enquanto houver avisos nos campos, não é possível salvar.</p>}
              {current.warnings.length > 0 && (
                <p>Agora: {current.warnings.map((w) => MISSING[w as keyof typeof MISSING] ?? w).join(' ')} Isso não impede o agendamento, só uma ocorrência que aconteça nessa situação.</p>
              )}
              <p>{SCHEDULE_TEXT.TOLERANCE(current.toleranceSeconds, current.offerMinutes)}</p>
            </>
          )}
        </section>
      </Stack>
    </StepUpDialog>
  );
}
