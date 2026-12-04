import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Card, Grid, Heading, StateView, Stack, Text } from 'nekkora-lib';
import { isApiError } from '../../api/http';
import { getAutomationExecutionSummary } from '../../api/product';
import type { AutomationExecutionSummary as Summary } from '../../api/v1';
import { useSession } from '../../area/session';
import { orgPath } from '../../auth/organization';
import { ATTENTION_LABEL, OUTCOME } from '../ExecutionsPage';
import { formatDateTime, offsetLabel } from '../executions/format';
import { Metric } from '../home/Dashboard';
import { DateTimeText, RouteLink } from './shared';

/**
 * AUTOMACAO-UI-001 — resumo das execuções na página da automação, no padrão visual do Início. Os números vêm prontos da API
 * (getAutomationExecutionSummary, agregação no banco sobre todas as execuções da automação): a tela não soma página nem
 * reinterpreta situação.
 *
 * - Período fixo "Últimos 7 dias", calculado quando a consulta é feita; conta pela data em que a Platform registrou o pedido
 *   (a convenção do Início).
 * - "Em andamento agora" não depende do período: uma execução pedida antes da janela continua contando.
 * - A última execução é a de TODO o histórico, com a data visível.
 * - Falha na consulta: aviso com "Tentar novamente", sem números (nenhum zero que não foi confirmado).
 */

export const SUMMARY_DAYS = 7;
const PERIOD_MS = SUMMARY_DAYS * 86_400_000;

const count = (n: number) => n.toLocaleString('pt-BR');
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

type Load = { status: 'loading' } | { status: 'ready'; data: Summary } | { status: 'error' } | { status: 'hidden' };

/** O detalhe de cada origem; o pedido ao Agent anterior que não virou execução não tem página própria. */
function executionPath(org: string, l: NonNullable<Summary['lastExecution']>): string | null {
  if (!l.id) return null;
  switch (l.kind) {
    case 'platform':
      return orgPath.execution(org, l.id);
    case 'local_agent':
      return orgPath.agentRun(org, l.id);
    case 'remote':
      return orgPath.remoteExecution(org, l.id);
    default:
      return null;
  }
}

/** As situações do período que não são sucesso confirmado nem falha: fecham a conta do total sem virar uma nem outra. */
function OtherOutcomes({ p }: { p: Summary['period'] }) {
  const others: [number, string][] = [
    [p.noErrorSignaled, plural(p.noErrorSignaled, 'terminou sem erro sinalizado', 'terminaram sem erro sinalizado')],
    [p.unconfirmed, plural(p.unconfirmed, 'com resultado não confirmado', 'com resultado não confirmado')],
    [p.cancelled, plural(p.cancelled, 'cancelada', 'canceladas')],
    [p.notStarted, plural(p.notStarted, 'não iniciada (recusada, expirada ou que não chegou a começar)', 'não iniciadas (recusadas, expiradas ou que não chegaram a começar)')],
    [p.inProgress, plural(p.inProgress, 'ainda em andamento', 'ainda em andamento')],
  ];
  const shown = others.filter(([n]) => n > 0);
  if (shown.length === 0) return null;
  return (
    <Text className="pw-dash__others">
      <strong>O total do período também inclui:</strong> {shown.map(([, text]) => text).join(' · ')}. Essas situações não contam como sucesso
      confirmado nem como falha.
    </Text>
  );
}

function LastExecution({ last }: { last: NonNullable<Summary['lastExecution']> }) {
  const { org } = useSession();
  const outcome = OUTCOME[last.outcome];
  const path = executionPath(org, last);
  return (
    <Card variant="outlined" padding="lg" className="pw-auto-sum__last">
      <Stack gap={3}>
        <div>
          <Heading level={3} className="pw-auto-sum__last-title">
            Última execução
          </Heading>
          <Text variant="body-sm" color="secondary">
            A mais recente de todo o histórico, não só do período.
          </Text>
        </div>
        <dl className="pw-dash__facts">
          <div>
            <dt>Situação</dt>
            <dd className="pw-dash__last">
              <Badge tone={outcome.tone}>{outcome.label}</Badge>
              {last.attention && <Badge tone="warning">{ATTENTION_LABEL}</Badge>}
            </dd>
          </div>
          <div>
            <dt>Pedida em</dt>
            <dd>
              <DateTimeText iso={last.requestedAt} />
            </dd>
          </div>
          <div>
            <dt>Versão</dt>
            <dd>
              {last.automationVersionId && last.versionNumber != null ? (
                <RouteLink to={orgPath.version(org, last.automationVersionId)}>versão {last.versionNumber}</RouteLink>
              ) : (
                'Sem versão registrada (Python externo monitorado)'
              )}
            </dd>
          </div>
        </dl>
        {path ? (
          <div>
            <RouteLink to={path} arrow>
              Abrir os detalhes da execução
            </RouteLink>
          </div>
        ) : (
          <Text variant="body-sm" color="secondary">
            Pedido ao Agent anterior que não virou execução: não há página de detalhes.
          </Text>
        )}
      </Stack>
    </Card>
  );
}

function Indicators({ s }: { s: Summary }) {
  const p = s.period;
  const now = s.inProgressNow;
  return (
    <Stack gap={4}>
      {p.total === 0 && (
        <Alert tone="info" title="Nenhuma execução pedida nos últimos 7 dias.">
          A automação já tem execuções em outros períodos: a última aparece abaixo.
        </Alert>
      )}
      <Grid minColumnWidth="15rem" gap={4}>
        <Metric
          icon="executions"
          tone="accent"
          label="Execuções no período"
          value={count(p.total)}
          caption={p.total === 0 ? 'Nenhuma execução pedida no período.' : 'Pedidas no período, inclusive as que não chegaram a começar.'}
        />
        <Metric icon="check-circle" tone="success" label="Concluídas com sucesso confirmado" value={count(p.succeeded)} caption="Terminar sem erro sinalizado não conta aqui." />
        <Metric icon="x-circle" tone="danger" label="Execuções com falha sinalizada" value={count(p.failed)} caption="A automação executou e falhou, ou passou do tempo." />
        <Metric
          icon="clock"
          tone="info"
          label="Em andamento agora"
          value={count(now.total)}
          caption={
            now.total === 0
              ? 'Nenhuma agora, em qualquer período.'
              : `${plural(now.running, 'executando', 'executando')} · ${plural(now.waiting, 'aguardando o início', 'aguardando o início')}. Em qualquer período.`
          }
        />
      </Grid>
      <OtherOutcomes p={p} />
    </Stack>
  );
}

/**
 * `enabled`: a pessoa pode ler as execuções (automation.read no ambiente). Sem ela, a seção não consulta nem aparece. `refresh`:
 * muda a cada "Atualizar" da página — uma consulta nova, com o período recalculado. `onGone`: 404 = a automação deixou de
 * existir para quem consulta (o mesmo tratamento das outras leituras da página).
 */
export function AutomationExecutionSummary({ automationId, enabled, refresh, onGone }: { automationId: string; enabled: boolean; refresh: number; onGone: () => void }) {
  const { org, expired } = useSession();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const gone = useRef(onGone);
  gone.current = onGone;

  useEffect(() => {
    const gen = ++generation.current;
    if (!enabled) return;
    const now = Date.now();
    const r = { from: new Date(now - PERIOD_MS).toISOString(), to: new Date(now).toISOString() };
    setRange(r);
    setLoad({ status: 'loading' });
    getAutomationExecutionSummary(org, automationId, r)
      // a resposta só vale para a consulta em vigor (outra automação, outra organização ou um "Atualizar" depois a descartam)
      .then((data) => gen === generation.current && setLoad({ status: 'ready', data }))
      .catch((e) => {
        if (gen !== generation.current) return;
        if (isApiError(e, 'unauthenticated')) return expired();
        if (isApiError(e, 'not_found')) return gone.current();
        setLoad(isApiError(e, 'forbidden') ? { status: 'hidden' } : { status: 'error' });
      });
    return () => {
      generation.current++;
    };
  }, [org, automationId, enabled, refresh, attempt, expired]);

  if (!enabled || load.status === 'hidden') return null;

  return (
    <section className="pw-prod__section" aria-labelledby="resumo-execucoes-titulo" aria-busy={load.status === 'loading'}>
      <div className="pw-dash__section-head">
        <Heading level={2} id="resumo-execucoes-titulo" className="pw-prod__section-title">
          Resumo de execuções
        </Heading>
        {range && (
          <Text variant="body-sm" color="secondary">
            Últimos 7 dias: de <time dateTime={range.from}>{formatDateTime(range.from).text}</time> até{' '}
            <time dateTime={range.to}>{formatDateTime(range.to).text}</time> · horários em {offsetLabel(new Date(range.to))}. Contam as execuções pedidas
            nesse intervalo.
          </Text>
        )}
      </div>
      {load.status === 'loading' ? (
        <StateView status="loading" title="Carregando o resumo de execuções…" />
      ) : load.status === 'error' ? (
        <Alert
          tone="warning"
          title="Não foi possível carregar o resumo de execuções."
          action={
            <Button size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              Tentar novamente
            </Button>
          }
        >
          Os números não aparecem enquanto a consulta não responder: nenhum valor parcial ou zerado é mostrado. As versões continuam disponíveis abaixo.
        </Alert>
      ) : load.data.lastExecution === null ? (
        <Card variant="outlined" padding="lg">
          <StateView status="neutral" title="Esta automação ainda não possui execuções" description="Quando alguém pedir uma execução, o resumo aparece aqui." />
        </Card>
      ) : (
        <>
          <Indicators s={load.data} />
          <LastExecution last={load.data.lastExecution} />
        </>
      )}
    </section>
  );
}
