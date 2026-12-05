import type { RefObject } from 'react';
import { Badge, DescriptionList, Dialog, Heading, Stack, StateView, Text } from 'nekkora-lib';
import type { LifecycleVersion } from '../../api/lifecycle';
import { DateTimeText } from './shared';
import { mib } from './draftPackage';

/**
 * VERSAO-UI-001 — "Detalhes da versão": o cartão descritivo e as informações do pacote, que saíram do conteúdo principal
 * da página. Simplificação visual: os identificadores técnicos do pacote (SHA-256 dos bytes do ZIP e impressão do
 * pacote) não são mostrados aqui nem na página, mas continuam na resposta da API e nas conferências (publicação e
 * envio). A lista de dependências também não se repete aqui: fica no bloco "Python e dependências".
 *
 * O contrato não tem descrição de versão; o diálogo mostra só o que a API devolve.
 */
export function VersionDetailsDialog({
  open,
  onClose,
  returnFocus,
  version: v,
}: {
  open: boolean;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  version: LifecycleVersion;
}) {
  const draft = v.status === 'DRAFT';
  const art = v.artifact ?? null;
  const external = art?.packageKind === 'EXTERNAL_PYTHON';
  const missing = (value: string | number | null | undefined, empty = 'Não informado') => (value === null || value === undefined || value === '' ? empty : value);
  const project = [art?.packageName, art?.packageVersion].filter(Boolean).join(' ');

  return (
    <Dialog open={open} size="lg" title="Detalhes da versão" onClose={onClose} returnFocus={returnFocus}>
      <Stack gap={5}>
        <section aria-labelledby="detalhes-versao-titulo">
          <Stack gap={2}>
            <Heading level={3} id="detalhes-versao-titulo">
              Versão
            </Heading>
            <DescriptionList
              items={[
                {
                  key: 'estado',
                  term: 'Estado',
                  description: draft ? (
                    <Badge tone="neutral">Rascunho</Badge>
                  ) : (
                    <Badge tone="success" dot>
                      Publicada (imutável)
                    </Badge>
                  ),
                },
                { key: 'criada', term: 'Criada em', description: <DateTimeText iso={v.createdAt} /> },
                { key: 'publicada', term: 'Publicada em', description: <DateTimeText iso={v.publishedAt} empty="Não publicada" /> },
                { key: 'entrada', term: 'Arquivo de entrada', description: missing(v.entrypoint) },
              ]}
            />
          </Stack>
        </section>

        <section aria-labelledby="detalhes-pacote-titulo">
          <Stack gap={2}>
            <Heading level={3} id="detalhes-pacote-titulo">
              Pacote
            </Heading>
            {art ? (
              <DescriptionList
                items={[
                  { key: 'tipo', term: 'Tipo do pacote', description: external ? 'Python externo (sem framework Nekkora)' : 'Formato Studio' },
                  { key: 'tam', term: 'Tamanho', description: art.sizeBytes !== undefined && art.sizeBytes !== null ? mib(art.sizeBytes) : 'Não informado' },
                  { key: 'arqs', term: 'Quantidade de arquivos', description: missing(art.filesCount) },
                  ...(external
                    ? [{ key: 'pkg', term: 'Projeto e versão (declarados)', description: project || 'Não declarados' }]
                    : [
                        { key: 'fw', term: 'Framework', description: missing(art.framework) },
                        { key: 'modo', term: 'Modo de execução', description: missing(art.executionMode) },
                      ]),
                  { key: 'man', term: 'Versão do manifesto', description: missing(art.manifestVersion) },
                  { key: 'py', term: 'Python exigido pelo pacote', description: missing(art.pythonRequirement, 'Não declarado') },
                  {
                    key: 'gerador',
                    term: 'Gerador (declarado)',
                    description: art.declaredGenerator ? `${art.declaredGenerator} — declarado no manifesto, não verificado` : 'Não declarado',
                  },
                  { key: 'recebido', term: 'Recebido em', description: <DateTimeText iso={art.receivedAt} /> },
                ]}
              />
            ) : (
              <StateView status="neutral" title="Esta versão ainda não tem pacote." />
            )}
            {art && (
              <Text variant="body-sm" color="secondary">
                O gerador e o projeto são o que o manifesto do pacote declara: não são uma assinatura nem uma certificação. As
                bibliotecas do pacote aparecem em “Python e dependências”.
              </Text>
            )}
          </Stack>
        </section>
      </Stack>
    </Dialog>
  );
}
