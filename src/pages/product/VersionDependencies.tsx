import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Alert, Badge, Button, Card, Dialog, Heading, Input, RadioGroup, Stack, Table, Text, type TableColumn } from 'nekkora-lib';
import {
  declareVersionRuntimeRequirements,
  getVersionRuntimeRequirements,
  previewVersionRuntimeRequirements,
  type PackageRequirementsFile,
  type PreviewLine,
  type RequirementLine,
  type RequirementOrigin,
  type RuntimeRequirementItem,
  type RuntimeRequirementsPreview,
  type VersionRuntimeRequirements,
} from '../../api/runtimeRequirements';
import { hasReason, isApiError } from '../../api/http';
import { useSession } from '../../area/session';
import { DateTimeText, LoadErrorState } from './shared';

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

/**
 * AMBIENTE-PYTHON-002 — dependências de uma versão (077). As do pacote vêm fixas (mudar exige outro pacote); as
 * acrescentadas aqui valem só para esta versão. A leitura de cada texto é feita pela API (as mesmas regras do aplicativo):
 * a tela só mostra o que ela devolve. Importar ou incluir passa sempre por uma prévia; nada é gravado até "Salvar".
 *
 * VERSAO-UI-001: é a parte "Dependências" do bloco "Python e dependências" da página da versão (título de nível 3, com
 * o id `dependencias-titulo` que o atalho "Declarar as dependências desta versão" usa).
 */

const NL = String.fromCharCode(10);
const MAX_FILE_BYTES = 256 * 1024;

export const ORIGIN: Record<RequirementOrigin | 'PACKAGE', string> = {
  PACKAGE: 'Pacote (fixa)',
  PACKAGE_FILE: 'Arquivo do pacote',
  IMPORT: 'Importação',
  MANUAL: 'Edição manual',
  AUTOMATION: 'Declaração anterior da automação',
};

export const DEPS = {
  TITLE: 'Dependências',
  INTRO:
    'Bibliotecas necessárias para esta versão. As incluídas no pacote são fixas; as adicionadas aqui valem somente para esta versão. No modo “Ambiente por execução”, as dependências autorizadas são instaladas em um ambiente temporário. No modo “Python preparado”, elas precisam estar disponíveis no Python escolhido.',
  NO_PACKAGE: 'Envie o pacote para conferir as dependências desta versão.',
  FILE_FOUND: (n: number) => `Encontramos requirements.txt na raiz do pacote: ${n} ${n === 1 ? 'biblioteca' : 'bibliotecas'} com versão exata.`,
  FILE_ABSENT:
    'O pacote não tem requirements.txt na raiz. Você pode importar um arquivo, incluir bibliotecas ou seguir só com as do pacote.',
  FILE_TOO_LARGE: 'O requirements.txt do pacote passa de 256 KiB e não foi lido. Importe um arquivo menor ou inclua as bibliotecas.',
  FILE_UNREADABLE: 'O requirements.txt do pacote não é um texto UTF-8 e não foi lido. Importe o arquivo salvo em UTF-8 ou inclua as bibliotecas.',
  FILE_NOT_READ: 'Este pacote foi enviado antes da leitura automática do requirements.txt. Se quiser, importe o arquivo.',
  FILE_TRUNCATED: 'O requirements.txt do pacote tem mais de 400 linhas; só as primeiras foram lidas e ele não foi usado.',
  FILE_NOT_IN_LIST: (n: number) => `${n} ${n === 1 ? 'biblioteca do arquivo ainda não está' : 'bibliotecas do arquivo ainda não estão'} na lista:`,
  FILE_ADOPT: 'Adicionar à lista',
  FILE_PROBLEMS: 'Estas linhas do arquivo não foram usadas:',
  FILE_CONFLICT: (file: string, fixed: string) => `O arquivo pede ${file}, mas o pacote fixa ${fixed}. Para mudar a do pacote, gere um pacote novo.`,
  LEGACY: (rev: number) =>
    `Esta versão usa a declaração anterior da automação (revisão ${rev}). Ao salvar, a lista passa a ser só desta versão; as outras versões não mudam.`,
  EMPTY: 'Nenhuma biblioteca além das do pacote.',
  NOT_DECLARED: 'As dependências desta versão ainda não foram conferidas. Salve a lista (mesmo vazia) para confirmar.',
  UNSAVED: 'Alterações não salvas',
  ADD_LEGEND: 'Incluir biblioteca',
  LIB: 'Biblioteca',
  VER: 'Versão',
  LIB_HINT: 'Nome no PyPI, por exemplo requests',
  VER_HINT: 'Versão exata, por exemplo 2.32.3',
  NEED_BOTH: 'Informe a biblioteca e a versão exata.',
  IMPORT: 'Importar requirements.txt',
  SAVE: (n: number | undefined) => `Salvar dependências da versão ${n ?? ''}`.trim(),
  DISCARD: 'Descartar alterações',
  SAVED: (n: number | undefined, rev: number) => `Dependências da versão ${n ?? ''} salvas (revisão ${rev}). Valem só para esta versão.`,
  NEW_ACCEPT: (names: string) => `Estas máquinas vão precisar de um novo aceite do ambiente por execução desta versão: ${names}.`,
  CHANGED:
    'Outra pessoa salvou as dependências desta versão enquanto você editava. A tela mostra a lista dela abaixo e manteve as suas alterações; confira e salve de novo se ainda for o caso. Nada foi gravado.',
  PACKAGE_CHANGED: 'O pacote desta versão mudou. A lista manteve as suas alterações; confira abaixo o que o pacote traz agora.',
  READ_ONLY: 'Só quem gerencia esta automação pode alterar as dependências.',
} as const;

/** O que aconteceu com cada linha de uma prévia, em palavras. */
export function outcomeText(l: PreviewLine): string {
  switch (l.outcome) {
    case 'ADDED':
      return 'Entra na lista';
    case 'ALREADY_IN_PACKAGE':
      return 'Já vem no pacote: não gera outra linha';
    case 'ALREADY_LISTED':
      return 'Já está na lista: não gera outra linha';
    case 'CONFLICT_PACKAGE':
      return `O pacote fixa ${l.conflictsWith ?? 'outra versão'}: para mudar, gere um pacote novo`;
    case 'CONFLICT_LISTED':
      return `A lista já tem ${l.conflictsWith ?? 'outra versão'}: deixe uma só (edite ou remova a existente)`;
    default:
      return LINE_KIND[l.kind] ?? 'Linha não reconhecida';
  }
}

const split = (dependency: string) => {
  const [name, version = ''] = dependency.split('==', 2);
  return { name, version };
};

type Load = { status: 'loading' } | { status: 'ready'; view: VersionRuntimeRequirements } | { status: 'absent' } | { status: 'error'; error: unknown };
type ImportState = {
  title: string;
  text: string;
  origin: 'IMPORT' | 'PACKAGE_FILE';
  mode: 'ADD' | 'REPLACE';
  preview: RuntimeRequirementsPreview | null;
  busy: boolean;
  error: string | null;
};
type Notice = { tone: 'success' | 'warning' | 'danger' | 'info'; text: string };
type Row = { key: string; dependency: string; origin: RequirementOrigin | 'PACKAGE'; index: number | null };

export function VersionDependencies({
  versionId,
  versionNumber,
  packageSha,
  canManage,
}: {
  versionId: string;
  versionNumber: number | undefined;
  /** SHA-256 do pacote atual: quando muda (rascunho com pacote novo), a leitura é refeita sem perder a lista editada. */
  packageSha: string | null | undefined;
  canManage: boolean;
}) {
  const { org, expired } = useSession();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [draft, setDraft] = useState<RuntimeRequirementItem[] | null>(null);
  const [lib, setLib] = useState('');
  const [ver, setVer] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ index: number; lib: string; ver: string; error: string | null; busy: boolean } | null>(null);
  const [imp, setImp] = useState<ImportState | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const lastSha = useRef(packageSha);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const reload = useCallback(async () => {
    const gen = ++generation.current;
    try {
      const view = await getVersionRuntimeRequirements(org, versionId);
      if (gen === generation.current) setLoad({ status: 'ready', view });
      return view;
    } catch (e) {
      if (gen !== generation.current) return null;
      if (isApiError(e, 'unauthenticated')) {
        expired();
        return null;
      }
      setLoad(isApiError(e, 'not_found') ? { status: 'absent' } : { status: 'error', error: e });
      return null;
    }
  }, [org, versionId, expired]);

  useEffect(() => {
    void reload();
    return () => {
      generation.current++;
    };
  }, [reload]);

  // pacote novo no rascunho: relê sem apagar o que a pessoa editou
  useEffect(() => {
    if (lastSha.current === packageSha) return;
    lastSha.current = packageSha;
    void reload().then(() => {
      if (draftRef.current) setNotice({ tone: 'info', text: DEPS.PACKAGE_CHANGED });
    });
  }, [packageSha, reload]);

  if (load.status === 'loading' || load.status === 'absent') return null;

  const section = (children: React.ReactNode) => (
    <div className="pw-version__block" role="group" aria-labelledby="dependencias-titulo">
      <Heading level={3} id="dependencias-titulo" className="pw-prod__section-title">
        {DEPS.TITLE}
      </Heading>
      {children}
    </div>
  );

  if (load.status === 'error') return section(<LoadErrorState error={load.error} onRetry={() => void reload()} />);
  const view = load.view;
  if (!view.hasPackage) return section(<Text color="secondary">{DEPS.NO_PACKAGE}</Text>);

  const editable = canManage && (view.versionStatus === 'DRAFT' || view.versionStatus === 'PUBLISHED');
  const serverItems = view.declared?.items ?? [];
  const items = draft ?? serverItems;
  const dirty = draft !== null;

  const rows: Row[] = [
    ...view.packageDependencies.map((d) => ({ key: `p:${d}`, dependency: d, origin: 'PACKAGE' as const, index: null })),
    ...items.map((i, index) => ({ key: `a:${i.dependency}`, dependency: i.dependency, origin: i.origin, index })),
  ];

  const preview = (text: string, mode: 'ADD' | 'REPLACE', origin: 'IMPORT' | 'MANUAL' | 'PACKAGE_FILE', current: RuntimeRequirementItem[]) =>
    previewVersionRuntimeRequirements(org, versionId, { current, text, mode, origin });

  const failText = (e: unknown) => {
    if (isApiError(e, 'unauthenticated')) {
      expired();
      return null;
    }
    return 'Não foi possível conferir agora. Tente de novo; a lista não mudou.';
  };

  /** Resultado de uma linha só (inclusão ou edição): devolve o erro a mostrar, ou null quando entrou. */
  const single = (p: RuntimeRequirementsPreview): string | null => {
    const l = p.lines[0];
    if (!l) return DEPS.NEED_BOTH;
    if (l.outcome === 'ADDED') return null;
    return outcomeText(l);
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!lib.trim() || !ver.trim()) return setAddError(DEPS.NEED_BOTH);
    setAdding(true);
    try {
      const p = await preview(`${lib.trim()}==${ver.trim()}`, 'ADD', 'MANUAL', items);
      const err = single(p);
      if (err && p.lines[0]?.outcome !== 'ALREADY_IN_PACKAGE' && p.lines[0]?.outcome !== 'ALREADY_LISTED') return setAddError(err);
      setAddError(null);
      if (err) {
        setNotice({ tone: 'info', text: `${lib.trim()}==${ver.trim()}: ${err}.` });
      } else {
        setDraft(p.items);
      }
      setLib('');
      setVer('');
    } catch (x) {
      const t = failText(x);
      if (t) setAddError(t);
    } finally {
      setAdding(false);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    if (!editing.lib.trim() || !editing.ver.trim()) return setEditing({ ...editing, error: DEPS.NEED_BOTH });
    setEditing({ ...editing, busy: true });
    const others = items.filter((_, i) => i !== editing.index);
    try {
      const p = await preview(`${editing.lib.trim()}==${editing.ver.trim()}`, 'ADD', 'MANUAL', others);
      const l = p.lines[0];
      if (l?.outcome === 'ADDED') {
        const added = p.items[p.items.length - 1];
        const next = [...others];
        next.splice(editing.index, 0, added);
        setDraft(next);
        setEditing(null);
      } else if (l?.outcome === 'ALREADY_LISTED' || l?.outcome === 'ALREADY_IN_PACKAGE') {
        // a edição virou igual a outra linha: fica uma só
        setDraft(others);
        setEditing(null);
        setNotice({ tone: 'info', text: `${editing.lib.trim()}==${editing.ver.trim()}: ${outcomeText(l)}.` });
      } else {
        setEditing({ ...editing, busy: false, error: l ? outcomeText(l) : DEPS.NEED_BOTH });
      }
    } catch (x) {
      const t = failText(x);
      setEditing(t ? { ...editing, busy: false, error: t } : null);
    }
  };

  const remove = (index: number) => {
    setNotice(null);
    setDraft(items.filter((_, i) => i !== index));
  };

  const runImport = async (state: ImportState) => {
    setImp({ ...state, busy: true, error: null, preview: null });
    try {
      const p = await preview(state.text, state.mode, state.origin, items);
      setImp({ ...state, busy: false, error: null, preview: p });
    } catch (x) {
      const t = failText(x);
      if (t) setImp({ ...state, busy: false, error: t, preview: null });
      else setImp(null);
    }
  };

  const chooseFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setNotice(null);
    if (f.size > MAX_FILE_BYTES) return setNotice({ tone: 'warning', text: `O arquivo ${f.name} passa de 256 KiB e não foi lido. A lista não mudou.` });
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer());
    } catch {
      return setNotice({ tone: 'warning', text: `O arquivo ${f.name} não é um texto UTF-8 e não foi lido. A lista não mudou.` });
    }
    void runImport({ title: `Importar ${f.name}`, text, origin: 'IMPORT', mode: 'ADD', preview: null, busy: true, error: null });
  };

  const adoptFromPackage = (file: PackageRequirementsFile) =>
    void runImport({
      title: 'Adicionar do requirements.txt do pacote',
      text: file.notInList.join(NL),
      origin: 'PACKAGE_FILE',
      mode: 'ADD',
      preview: null,
      busy: true,
      error: null,
    });

  const confirmImport = () => {
    if (!imp?.preview?.resolved) return;
    setDraft(imp.preview.items);
    setImp(null);
  };

  const save = async () => {
    setSaving(true);
    setNotice(null);
    const before = view.acceptedMachines.map((m) => m.name);
    try {
      const next = await declareVersionRuntimeRequirements(org, versionId, {
        items,
        ...(view.declared ? { expectedRevision: view.declared.revision } : {}),
      });
      setLoad({ status: 'ready', view: next });
      setDraft(null);
      const text = DEPS.SAVED(versionNumber, next.declared?.revision ?? 0) + (before.length ? ` ${DEPS.NEW_ACCEPT(before.join(', '))}` : '');
      setNotice({ tone: before.length ? 'warning' : 'success', text });
    } catch (e) {
      if (isApiError(e, 'unauthenticated')) return expired();
      if (hasReason(e, 'conflict', 'runtime_requirements_changed')) {
        await reload();
        setNotice({ tone: 'warning', text: DEPS.CHANGED });
      } else if (hasReason(e, 'conflict', 'runtime_requirements_conflict')) {
        setNotice({
          tone: 'danger',
          text: 'Uma biblioteca da lista contradiz uma do pacote ou outra da lista. Ajuste e salve de novo; para mudar uma do pacote, gere um pacote novo. Nada foi gravado.',
        });
      } else if (hasReason(e, 'conflict', 'runtime_requirements_unresolved')) {
        setNotice({ tone: 'danger', text: 'Há uma biblioteca sem versão exata na lista. Ajuste e salve de novo. Nada foi gravado.' });
      } else if (isApiError(e, 'conflict')) {
        setNotice({ tone: 'danger', text: 'A versão não aceita mais alterações (arquivada?). Nada foi gravado.' });
      } else {
        setNotice({ tone: 'danger', text: 'Não foi possível salvar agora. A lista na tela foi mantida; tente de novo.' });
      }
    } finally {
      setSaving(false);
    }
  };

  const columns: TableColumn<Row>[] = [
    {
      key: 'lib',
      header: DEPS.LIB,
      render: (r) =>
        editing && r.index === editing.index ? (
          <Input
            label={`${DEPS.LIB} (editando)`}
            size="sm"
            value={editing.lib}
            onChange={(e) => setEditing({ ...editing, lib: e.target.value, error: null })}
            onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
          />
        ) : (
          <code>{split(r.dependency).name}</code>
        ),
    },
    {
      key: 'ver',
      header: DEPS.VER,
      render: (r) =>
        editing && r.index === editing.index ? (
          <Input
            label={`${DEPS.VER} (editando)`}
            size="sm"
            value={editing.ver}
            error={editing.error ?? undefined}
            onChange={(e) => setEditing({ ...editing, ver: e.target.value, error: null })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void saveEdit();
              if (e.key === 'Escape') setEditing(null);
            }}
          />
        ) : (
          split(r.dependency).version
        ),
    },
    { key: 'origem', header: 'Origem', render: (r) => ORIGIN[r.origin] },
    ...(editable
      ? [
          {
            key: 'acoes',
            header: 'Ações',
            render: (r: Row) =>
              r.index === null ? (
                <Text variant="body-sm" color="secondary">
                  Mudar exige outro pacote
                </Text>
              ) : editing && r.index === editing.index ? (
                <span className="pw-deps__actions">
                  <Button size="sm" loading={editing.busy} onClick={() => void saveEdit()}>
                    Aplicar
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                    Cancelar
                  </Button>
                </span>
              ) : (
                <span className="pw-deps__actions">
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`Editar ${r.dependency}`}
                    disabled={!!editing}
                    onClick={() => setEditing({ index: r.index!, ...{ lib: split(r.dependency).name, ver: split(r.dependency).version }, error: null, busy: false })}
                  >
                    Editar
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={`Remover ${r.dependency}`} disabled={!!editing} onClick={() => remove(r.index!)}>
                    Remover
                  </Button>
                </span>
              ),
          },
        ]
      : []),
  ];

  const file = view.packageFile;
  const problems = file?.lines.filter((l) => l.problem) ?? [];

  return section(
    <Card variant="outlined" padding="lg">
      <Stack gap={3}>
        <Text>{DEPS.INTRO}</Text>

        {file && <PackageFileInfo file={file} problems={problems} canAdopt={editable && !editing} onAdopt={() => adoptFromPackage(file)} />}

        {view.declared?.scope === 'AUTOMATION' && <Alert tone="info">{DEPS.LEGACY(view.declared.revision)}</Alert>}
        {!view.declared && !dirty && <Alert tone="warning">{DEPS.NOT_DECLARED}</Alert>}

        <div className="pw-prod__scroll" role="region" aria-label="Bibliotecas desta versão" tabIndex={0}>
          {rows.length > 0 ? (
            <Table columns={columns} data={rows} rowKey="key" size="sm" caption={`Bibliotecas da versão ${versionNumber ?? ''}: as do pacote e as acrescentadas na Platform.`} />
          ) : (
            <Text variant="body-sm" color="secondary">
              {DEPS.EMPTY}
            </Text>
          )}
        </div>
        {view.declared && !dirty && (
          <Text variant="body-sm" color="secondary">
            Revisão {view.declared.revision}, salva em <DateTimeText iso={view.declared.declaredAt} />.
          </Text>
        )}

        {editable ? (
          <>
            {/* VERSAO-UI-001: rótulos acima, ajuda e erro abaixo de cada campo; o botão alinha com os campos (version.css) */}
            <form className="pw-deps__add" onSubmit={(e) => void add(e)} aria-label={DEPS.ADD_LEGEND}>
              <Input label={DEPS.LIB} hint={DEPS.LIB_HINT} value={lib} onChange={(e) => (setLib(e.target.value), setAddError(null))} autoComplete="off" />
              <Input
                label={DEPS.VER}
                hint={DEPS.VER_HINT}
                value={ver}
                onChange={(e) => (setVer(e.target.value), setAddError(null))}
                error={addError ?? undefined}
                autoComplete="off"
              />
              <span className="pw-deps__add-button">
                <Button type="submit" variant="secondary" loading={adding} disabled={!!editing}>
                  Incluir biblioteca
                </Button>
              </span>
            </form>
            <span>
              <input ref={fileInput} type="file" accept=".txt,text/plain" hidden onChange={(e) => void chooseFile(e)} aria-hidden="true" tabIndex={-1} />
              <Button variant="secondary" disabled={!!editing} onClick={() => fileInput.current?.click()}>
                {DEPS.IMPORT}
              </Button>
            </span>
            {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
            {view.acceptedMachines.length > 0 && dirty && <Alert tone="warning">{DEPS.NEW_ACCEPT(view.acceptedMachines.map((m) => m.name).join(', '))}</Alert>}
            <div className="pw-deps__save" role="status" aria-live="polite">
              {dirty && <Badge tone="warning">{DEPS.UNSAVED}</Badge>}
              <Button disabled={(!dirty && !!view.declared) || saving || !!editing} loading={saving} onClick={() => void save()}>
                {DEPS.SAVE(versionNumber)}
              </Button>
              {dirty && (
                <Button variant="ghost" disabled={saving} onClick={() => (setDraft(null), setEditing(null), setNotice(null))}>
                  {DEPS.DISCARD}
                </Button>
              )}
            </div>
          </>
        ) : (
          <>
            {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
            {!canManage && (
              <Text variant="body-sm" color="secondary">
                {DEPS.READ_ONLY}
              </Text>
            )}
          </>
        )}

        {imp && (
          <ImportDialog
            state={imp}
            currentCount={items.length}
            onMode={(mode) => void runImport({ ...imp, mode })}
            onConfirm={confirmImport}
            onCancel={() => setImp(null)}
          />
        )}
      </Stack>
    </Card>,
  );
}

function PackageFileInfo({
  file,
  problems,
  canAdopt,
  onAdopt,
}: {
  file: PackageRequirementsFile;
  problems: PackageRequirementsFile['lines'];
  canAdopt: boolean;
  onAdopt: () => void;
}) {
  if (file.status === 'ABSENT') return <Alert tone="info">{DEPS.FILE_ABSENT}</Alert>;
  if (file.status === 'TOO_LARGE') return <Alert tone="warning">{DEPS.FILE_TOO_LARGE}</Alert>;
  if (file.status === 'UNREADABLE') return <Alert tone="warning">{DEPS.FILE_UNREADABLE}</Alert>;
  if (file.status === 'NOT_READ') return <Alert tone="info">{DEPS.FILE_NOT_READ}</Alert>;
  return (
    <Alert tone={problems.length || file.conflicts.length || file.truncated ? 'warning' : 'info'} title={DEPS.FILE_FOUND(file.dependencies.length)}>
      <Stack gap={2}>
        {file.truncated && <Text variant="body-sm">{DEPS.FILE_TRUNCATED}</Text>}
        {problems.length > 0 && (
          <div>
            <Text variant="body-sm">{DEPS.FILE_PROBLEMS}</Text>
            <ul aria-label="Linhas do requirements.txt do pacote que não foram usadas">
              {problems.map((l) => (
                <li key={l.number}>
                  <Text as="span" variant="body-sm">
                    Linha {l.number}: <code>{l.text}</code> — {LINE_KIND[l.kind] ?? 'linha não reconhecida'}
                  </Text>
                </li>
              ))}
            </ul>
          </div>
        )}
        {file.conflicts.map((c) => (
          <Text key={c.name} variant="body-sm">
            {DEPS.FILE_CONFLICT(c.declared, c.published)}
          </Text>
        ))}
        {file.notInList.length > 0 && (
          <div>
            <Text variant="body-sm">{DEPS.FILE_NOT_IN_LIST(file.notInList.length)}</Text>
            <ul aria-label="Bibliotecas do arquivo que ainda não estão na lista">
              {file.notInList.map((d) => (
                <li key={d}>
                  <code>{d}</code>
                </li>
              ))}
            </ul>
            {canAdopt && (
              <Button size="sm" variant="secondary" onClick={onAdopt}>
                {DEPS.FILE_ADOPT}
              </Button>
            )}
          </div>
        )}
      </Stack>
    </Alert>
  );
}

function ImportDialog({
  state,
  currentCount,
  onMode,
  onConfirm,
  onCancel,
}: {
  state: ImportState;
  currentCount: number;
  onMode: (mode: 'ADD' | 'REPLACE') => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const p = state.preview;
  const blocked = !p || !p.resolved;
  const lineColumns: TableColumn<PreviewLine>[] = [
    { key: 'n', header: 'Linha', render: (l) => l.number },
    { key: 't', header: 'Conteúdo', render: (l) => <code>{l.text}</code> },
    {
      key: 'o',
      header: 'O que acontece',
      render: (l) => (
        <Text as="span" variant="body-sm" color={l.outcome.startsWith('CONFLICT') || l.outcome === 'INVALID' ? 'danger' : undefined}>
          {outcomeText(l)}
        </Text>
      ),
    },
  ];
  const finalColumns: TableColumn<RuntimeRequirementItem>[] = [
    { key: 'lib', header: DEPS.LIB, render: (i) => <code>{split(i.dependency).name}</code> },
    { key: 'ver', header: DEPS.VER, render: (i) => split(i.dependency).version },
    { key: 'origem', header: 'Origem', render: (i) => ORIGIN[i.origin] },
  ];
  return (
    <Dialog
      open
      size="lg"
      title={state.title}
      description="Confira o que muda antes de confirmar. Nada é salvo até você salvar as dependências da versão."
      onClose={onCancel}
      busy={state.busy}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
          <Button disabled={blocked || state.busy} onClick={onConfirm}>
            Confirmar
          </Button>
        </>
      }
    >
      <Stack gap={3}>
        {state.origin === 'IMPORT' && (
          <RadioGroup
            legend="Como usar o arquivo"
            value={state.mode}
            onChange={(v) => onMode(v as 'ADD' | 'REPLACE')}
            options={[
              { value: 'ADD', label: 'Adicionar à lista', description: 'As bibliotecas do arquivo entram junto com as que já estão na lista.' },
              {
                value: 'REPLACE',
                label: 'Substituir bibliotecas adicionadas na Platform',
                description: `As ${currentCount} acrescentadas na Platform saem e entram as do arquivo. As do pacote continuam.`,
              },
            ]}
          />
        )}
        {state.busy && <Text variant="body-sm">Conferindo o arquivo…</Text>}
        {state.error && <Alert tone="warning">{state.error}</Alert>}
        {p && (
          <>
            {!p.resolved && (
              <Alert tone="danger" title="A importação não pode ser confirmada">
                Corrija as linhas marcadas no arquivo e importe de novo. A lista atual não mudou.
              </Alert>
            )}
            {p.lines.length === 0 ? (
              <Text variant="body-sm" color="secondary">
                O arquivo não tem nenhuma biblioteca (só linhas vazias ou comentários).
              </Text>
            ) : (
              <div className="pw-prod__scroll" role="region" aria-label="Linhas do arquivo" tabIndex={0}>
                <Table columns={lineColumns} data={p.lines} rowKey="number" size="sm" caption="Cada linha do arquivo e o que acontece com ela." />
              </div>
            )}
            <Text>
              <strong>Lista final das bibliotecas acrescentadas ({p.items.length})</strong>
            </Text>
            {p.items.length > 0 ? (
              <div className="pw-prod__scroll" role="region" aria-label="Lista final" tabIndex={0}>
                <Table columns={finalColumns} data={p.items} rowKey="dependency" size="sm" caption="A lista se você confirmar (as do pacote continuam fixas)." />
              </div>
            ) : (
              <Text variant="body-sm" color="secondary">
                {DEPS.EMPTY}
              </Text>
            )}
          </>
        )}
      </Stack>
    </Dialog>
  );
}
