/**
 * AGENDAMENTO-001 — textos dos Agendamentos. O nome no produto é "Agendamentos" (nunca "gatilhos"). A tela não calcula
 * ocorrências: formata o que a API devolveu (instante em UTC + fuso IANA do agendamento).
 */
import type { ScheduleOccurrenceAt, ScheduleProblem, ScheduleWeekday } from '../../api/schedules';
import { MISSING, REQUEST_REFUSAL } from '../agents/RemoteExecutions';

export const WEEKDAYS: { code: ScheduleWeekday; short: string; long: string }[] = [
  { code: 'SUNDAY', short: 'Dom', long: 'Domingo' },
  { code: 'MONDAY', short: 'Seg', long: 'Segunda-feira' },
  { code: 'TUESDAY', short: 'Ter', long: 'Terça-feira' },
  { code: 'WEDNESDAY', short: 'Qua', long: 'Quarta-feira' },
  { code: 'THURSDAY', short: 'Qui', long: 'Quinta-feira' },
  { code: 'FRIDAY', short: 'Sex', long: 'Sexta-feira' },
  { code: 'SATURDAY', short: 'Sáb', long: 'Sábado' },
];

/** No resumo ("Toda segunda, quarta e sexta"): o nome curto do dia, na ordem da semana. */
const IN_SENTENCE: Record<ScheduleWeekday, string> = {
  SUNDAY: 'domingo',
  MONDAY: 'segunda',
  TUESDAY: 'terça',
  WEDNESDAY: 'quarta',
  THURSDAY: 'quinta',
  FRIDAY: 'sexta',
  SATURDAY: 'sábado',
};

export const RECURRENCE_LABEL = { ONCE: 'Uma vez', DAILY: 'Todos os dias', WEEKLY: 'Dias da semana' } as const;
export type Recurrence = keyof typeof RECURRENCE_LABEL;

export const STATE_LABEL: Record<string, { label: string; tone: 'success' | 'warning' | 'neutral' | 'danger' }> = {
  ACTIVE: { label: 'Ativo', tone: 'success' },
  PAUSED: { label: 'Pausado', tone: 'warning' },
  ENDED: { label: 'Encerrado', tone: 'neutral' },
  DELETED: { label: 'Excluído', tone: 'neutral' },
};

/** O motivo da pausa como a tela mostra (D3: "Pausado: responsável sem autorização"). */
export const PAUSE_REASON: Record<string, string> = {
  PERSON: 'Pausado',
  RESPONSIBLE_UNAUTHORIZED: 'Pausado: responsável sem autorização',
  REVIEW_REQUIRED: 'Pausado: revisão necessária',
};

export const ENVIRONMENT_LABEL = { PREPARED: 'Python preparado', MANAGED: 'Ambiente por execução' } as const;

/** O fuso em palavras, com o identificador ("Horário de Brasília (America/Sao_Paulo)"). */
export function zoneLabel(timeZone: string): string {
  try {
    const part = new Intl.DateTimeFormat('pt-BR', { timeZone, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName');
    const name = part?.value;
    return name && name !== timeZone ? `${name.charAt(0).toUpperCase()}${name.slice(1)} (${timeZone})` : timeZone;
  } catch {
    return timeZone;
  }
}

/** O fuso em minúsculas dentro de uma frase ("— horário de Brasília"). */
function zoneInSentence(timeZone: string): string {
  try {
    const part = new Intl.DateTimeFormat('pt-BR', { timeZone, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName');
    // dentro da frase, as palavras genéricas em minúsculas ("horário padrão de Brasília"); os nomes próprios ficam
    return part?.value ? part.value.replace(/^Horário/, 'horário').replace(/\bPadrão\b/, 'padrão').replace(/\bde Verão\b/, 'de verão').replace(/^Hora/, 'hora') : timeZone;
  } catch {
    return timeZone;
  }
}

function joinPt(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;
}

/** "Toda segunda, quarta e sexta, às 08:30 — horário de Brasília." */
export function recurrenceSummary(r: { recurrence: Recurrence; date?: string | null; weekdays?: readonly ScheduleWeekday[] | null; time: string; timeZone: string }): string {
  const zone = zoneInSentence(r.timeZone);
  if (r.recurrence === 'ONCE') {
    const [y, m, d] = (r.date ?? '').split('-');
    return `Uma vez, em ${d}/${m}/${y}, às ${r.time} — ${zone}.`;
  }
  if (r.recurrence === 'DAILY') return `Todos os dias, às ${r.time} — ${zone}.`;
  const days = WEEKDAYS.filter((w) => r.weekdays?.includes(w.code)).map((w) => IN_SENTENCE[w.code]);
  if (days.length === 7) return `Todos os dias da semana, às ${r.time} — ${zone}.`;
  const weekend = days.every((d) => d === 'sábado' || d === 'domingo');
  return `${weekend ? 'Todo' : 'Toda'} ${joinPt(days)}, às ${r.time} — ${zone}.`;
}

/** Data e horário de uma ocorrência NO FUSO DO AGENDAMENTO (nunca no do navegador), com o fuso dito. */
export function occurrenceText(o: Pick<ScheduleOccurrenceAt, 'at' | 'timeZone'> & { nonexistentLocalTime?: boolean }): string {
  const when = new Intl.DateTimeFormat('pt-BR', {
    timeZone: o.timeZone,
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(o.at));
  return `${when} — ${zoneInSentence(o.timeZone)}${o.nonexistentLocalTime ? ' (este horário não existe neste dia, por mudança de horário: a ocorrência será pulada)' : ''}`;
}

/** Os fusos oferecidos: IANA do ambiente; o do navegador (válido) primeiro, depois America/Sao_Paulo (D6). */
export function timeZones(): string[] {
  const all: string[] = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['America/Sao_Paulo', 'UTC'];
  const browser = browserZone();
  const first = [browser, 'America/Sao_Paulo'].filter((z, i, a) => z && a.indexOf(z) === i);
  return [...first, ...all.filter((z) => !first.includes(z))];
}

/** D6: o fuso válido do navegador, senão America/Sao_Paulo. Só a sugestão: o salvo é o do agendamento. */
export function browserZone(): string {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    return z && all.includes(z) && !z.startsWith('Etc/') ? z : 'America/Sao_Paulo';
  } catch {
    return 'America/Sao_Paulo';
  }
}

/** Um problema da prévia, junto do campo. */
export function problemText(p: ScheduleProblem): string {
  const fixed: Record<string, string> = {
    REQUIRED: 'Obrigatório.',
    INVALID: 'Valor inválido.',
    TOO_LONG: 'Até 80 caracteres.',
    IN_PAST: 'A data e o horário já passaram. Escolha um momento futuro.',
    NOT_PUBLISHED: 'Escolha uma versão publicada desta automação.',
    NOT_ELIGIBLE: 'Esta máquina não está habilitada para esta automação neste ambiente de trabalho.',
    MANAGED_UNAVAILABLE: 'O ambiente por execução não está disponível nesta Platform.',
    MANAGED_NOT_AUTHORIZED:
      'Não há aceite vigente do ambiente por execução desta versão nesta máquina. Faça o aceite pela página da versão; o agendamento não aceita nada.',
    MANAGED_STALE: 'O aceite do ambiente por execução desta versão nesta máquina está desatualizado. Refaça o aceite pela página da versão.',
    REMOTE_EXECUTION_UNAVAILABLE: 'A execução remota não está disponível nesta Platform.',
    ORGANIZATION_HELD: 'A organização está bloqueada pela Nekkora. Procure o suporte.',
  };
  if (p.field === 'weekdays' && p.code === 'REQUIRED') return 'Escolha pelo menos um dia.';
  if (p.field === 'timeZone' && p.code === 'INVALID') return 'Escolha um fuso da lista (ex.: America/Sao_Paulo). Deslocamento fixo, como UTC-3, não vale.';
  if (p.field === 'time' && p.code === 'INVALID') return 'Informe hora e minuto (HH:MM).';
  return fixed[p.code] ?? MISSING[p.code as keyof typeof MISSING] ?? REQUEST_REFUSAL[p.code.toLowerCase()] ?? p.code;
}

/** Por que a ocorrência não iniciou, em palavras. */
export function occurrenceReason(reason: string | null): string {
  const r: Record<string, string> = {
    MISSED: 'Horário perdido: a Platform não conseguiu tratar a ocorrência dentro da tolerância. Ela não é executada depois.',
    OVERLAP: 'A ocorrência anterior deste agendamento ainda estava pendente ou em execução.',
    NONEXISTENT_LOCAL_TIME: 'O horário não existiu neste dia (mudança de horário).',
    RESPONSIBLE_UNAUTHORIZED: 'O responsável pelo agendamento não tem mais autorização. O agendamento foi pausado.',
    ORGANIZATION_HELD: 'A organização estava bloqueada pela Nekkora.',
    PYTHON_CHANGED: 'O Python escolhido para esta máquina mudou desde que o agendamento foi salvo. O agendamento foi pausado para revisão.',
    ACCEPTANCE_CHANGED: 'O aceite do ambiente por execução mudou desde que o agendamento foi salvo. O agendamento foi pausado para revisão.',
    CONDITIONS_CHANGED: 'As condições mudaram no momento da solicitação. Nada foi solicitado.',
  };
  if (!reason) return '';
  return r[reason] ?? REQUEST_REFUSAL[reason.toLowerCase()] ?? MISSING[reason as keyof typeof MISSING] ?? reason;
}

export const CANNOT_CREATE: Record<string, string> = {
  NO_PUBLISHED_VERSION: 'Esta automação ainda não tem versão publicada.',
  NO_ELIGIBLE_MACHINE: 'Nenhuma máquina habilitada para execução remota neste ambiente de trabalho.',
};

export const SCHEDULE_TEXT = {
  TOLERANCE: (seconds: number, minutes: number) =>
    `A Platform trata cada ocorrência até ${seconds} segundos depois do horário; a máquina pode buscar a solicitação até ${minutes} minutos depois do horário previsto. Isso não garante o início exato: a máquina precisa estar ligada e livre, e o preparo do ambiente leva tempo.`,
  NOT_CANCELLED: 'Uma execução já solicitada não é cancelada. Para cancelá-la, use a página da execução.',
  RESPONSIBLE: 'As execuções deste agendamento são solicitadas em nome do responsável, enquanto ele tiver autorização.',
  TAKE: 'Você passará a ser o responsável pelas execuções deste agendamento. A ação fica registrada.',
  PYTHON_NOTE: 'O Python é o escolhido para esta automação nesta máquina. Para trocá-lo, use a página da versão; o agendamento pedirá revisão.',
};
