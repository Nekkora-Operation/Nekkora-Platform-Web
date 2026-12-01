import { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import { Alert, Card, Heading, Link, Stack, Text } from 'nekkora-lib';
import { getRuntimeRequirements, type RequirementLine, type RuntimeRequirements as View } from '../../api/runtimeRequirements';
import { isApiError } from '../../api/http';
import { useSession } from '../../area/session';
import { orgPath } from '../../auth/organization';
import { DateTimeText, LoadErrorState } from './shared';

/**
 * Dependências na página da AUTOMAÇÃO. Desde a AMBIENTE-PYTHON-002 (077) elas são conferidas e salvas em cada VERSÃO (seção
 * "Dependências Python" da página da versão): aqui fica só um resumo, sem edição, do que vale para a versão publicada mais
 * recente e da declaração anterior da automação, que continua valendo para as versões sem declaração própria.
 *
 * Numa Platform sem o recurso (404), a seção não aparece.
 */

/** A situação de cada linha de um texto de dependências, nas palavras do aplicativo. */
export const LINE_KIND: Record<RequirementLine['kind'], string> = {
  EXACT: 'Dependência com versão exata',
  DUPLICATE: 'Repetida com a mesma versão: usada uma vez',
  CONFLICT: 'A mesma dependência aparece com versões ou extras diferentes: deixe uma só',
  RANGE: 'Faixa de versões: é preciso a versão exata (nome==1.2.3)',
  NO_VERSION: 'Sem versão: é preciso a versão exata (nome==1.2.3)',
  MARKER: "Marcador de ambiente (texto depois de ';'): não é representado",
  REMOTE: 'Instalação por endereço remoto ou repositório: não é representada',
  LOCAL_PATH: 'Caminho local ou arquivo: não é representado',
  INCLUDE: 'Inclui outro arquivo (-r ou -c): inclusões não são seguidas; traga as linhas para cá',
  OPTION: 'Opção do pip: não é representada',
  HASH: 'Fixa um hash (--hash): não é registrado',
  UNKNOWN: 'Linha não reconhecida',
};

export const BY_VERSION_TEXT =
  'As dependências Python são conferidas e salvas em cada versão, na seção "Dependências Python" da página da versão. Uma mudança numa versão não muda as outras.';
export const LEGACY_TEXT = (revision: number) =>
  `Declaração anterior da automação (revisão ${revision}): continua valendo para as versões que ainda não têm declaração própria.`;

type Load = { status: 'loading' } | { status: 'ready'; view: View } | { status: 'absent' } | { status: 'error'; error: unknown };

export function RuntimeRequirements({ automationId }: { automationId: string; canManage?: boolean }) {
  const { org, expired } = useSession();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const generation = useRef(0);

  const reload = useCallback(async () => {
    const gen = ++generation.current;
    try {
      const view = await getRuntimeRequirements(org, automationId);
      if (gen === generation.current) setLoad({ status: 'ready', view });
    } catch (e) {
      if (gen !== generation.current) return;
      if (isApiError(e, 'unauthenticated')) return expired();
      setLoad(isApiError(e, 'not_found') ? { status: 'absent' } : { status: 'error', error: e });
    }
  }, [org, automationId, expired]);

  useEffect(() => {
    void reload();
    return () => {
      generation.current++;
    };
  }, [reload]);

  if (load.status === 'loading' || load.status === 'absent') return null;

  return (
    <section className="pw-prod__section" aria-labelledby="dependencias-titulo">
      <Heading level={2} id="dependencias-titulo" className="pw-prod__section-title">
        Dependências Python
      </Heading>
      <Text variant="body-sm" color="secondary">
        {BY_VERSION_TEXT}
      </Text>
      {load.status === 'error' && <LoadErrorState error={load.error} onRetry={() => void reload()} />}
      {load.status === 'ready' && (
        <Card variant="outlined" padding="lg">
          <Stack gap={3}>
            {load.view.published ? (
              <Text>
                Versão publicada mais recente:{' '}
                <Link as={RouterLink} to={orgPath.version(org, load.view.published.automationVersionId)}>
                  versão {load.view.published.versionNumber}
                </Link>
                {' · '}
                {load.view.effective.dependencies.length === 0
                  ? 'nenhuma biblioteca'
                  : `${load.view.effective.dependencies.length} ${load.view.effective.dependencies.length === 1 ? 'biblioteca' : 'bibliotecas'}`}
                {load.view.declared?.scope === 'VERSION' ? ` (declaradas na versão, revisão ${load.view.declared.revision})` : ''}
              </Text>
            ) : (
              <Text variant="body-sm">Esta automação ainda não tem versão publicada.</Text>
            )}
            {load.view.published && load.view.effective.dependencies.length > 0 && (
              <ul className="pw-plain-list" aria-label="Dependências da versão publicada mais recente">
                {load.view.effective.dependencies.map((d) => (
                  <li key={d}>
                    <code>{d}</code>
                  </li>
                ))}
              </ul>
            )}
            {load.view.declared?.scope === 'AUTOMATION' && (
              <Alert tone="info">
                {LEGACY_TEXT(load.view.declared.revision)} Salva em <DateTimeText iso={load.view.declared.declaredAt} />.
              </Alert>
            )}
          </Stack>
        </Card>
      )}
    </section>
  );
}
