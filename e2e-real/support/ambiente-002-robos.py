"""AMBIENTE-PYTHON-002 - robos SINTETICOS do laboratorio, com bibliotecas REAIS do PyPI publico (nenhum indice local).

Cada robo e um pacote Python externo (nekkora-external.json 1.0.0) com o requirements.txt na RAIZ, listado no pacote, como o
gerado pelo aplicativo. Os robos nao acessam rede nem dados: so importam as bibliotecas e gravam em NEKKORA_SAIDA o que viram
(versoes, arquivos dos modulos e o prefixo do Python), para provar que vieram do ambiente temporario da tentativa.

Uso: python -I e2e-real/support/ambiente-002-robos.py <pasta de saida>  (no laboratorio: ../lab/robos)

AINDA NAO VALIDADO NO LABORATORIO REAL: os pacotes foram gerados e conferidos, mas o preparo e o roteiro da
AMBIENTE-PYTHON-002 ainda nao rodaram de ponta a ponta com eles (preparo interrompido por falta de memoria em 30/11).
"""
import hashlib
import io
import json
import os
import zipfile

import sys

SAIDA = os.path.abspath(sys.argv[1])
os.makedirs(SAIDA, exist_ok=True)

CABECALHO = '''"""Automacao SINTETICA do laboratorio AMBIENTE-PYTHON-002. Nao acessa rede nem dados."""
import importlib, importlib.metadata, json, os, sys, time
saida = os.environ["NEKKORA_SAIDA"]
visto = {"robo": %r, "prefix": sys.prefix, "base_prefix": sys.base_prefix, "executable": sys.executable, "pid": os.getpid(),
         "inicio": time.strftime("%%Y-%%m-%%dT%%H:%%M:%%S"), "modulos": {}, "arquivos": {}, "ausentes": []}
for dist, mod in %r:
    try:
        m = importlib.import_module(mod)
        visto["modulos"][dist] = importlib.metadata.version(dist)
        visto["arquivos"][mod] = getattr(m, "__file__", None)
    except Exception as e:
        visto["ausentes"].append(dist + ": " + type(e).__name__)
print("ambiente:", sys.prefix)
print("modulos:", visto["modulos"])
print("ausentes:", visto["ausentes"])
with open(os.path.join(saida, "ambiente.json"), "w", encoding="utf-8") as a:
    json.dump(visto, a, indent=1)
print("fim da execucao sintetica")
'''


def file_hash(data):
    try:
        t = data.decode('utf-8')
        data = t.replace('\r\n', '\n').encode('utf-8')
    except UnicodeDecodeError:
        pass
    return 'sha256:' + hashlib.sha256(data).hexdigest()


def robo(arquivo, nome, deps, requirements, modulos):
    files = {'main.py': (CABECALHO % (nome, modulos)).encode('utf-8')}
    if requirements is not None:
        files['requirements.txt'] = requirements.encode('utf-8')
    d = {'schema': 'nekkora-agent/external-python-package', 'version': '1.0.0', 'name': nome, 'packageVersion': '1.0.0', 'entry': 'main.py',
         'python': '>=3.9,<3.99', 'dependencies': deps, 'files': {k: file_hash(v) for k, v in files.items()},
         'generator': 'nekkora-lab-amb002/1.0.0'}
    b = io.BytesIO()
    with zipfile.ZipFile(b, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('nekkora-external.json', json.dumps(d, indent=2) + '\n')
        for k, v in files.items():
            z.writestr(k, v)
    open(os.path.join(SAIDA, arquivo), 'wb').write(b.getvalue())
    print(arquivo, hashlib.sha256(b.getvalue()).hexdigest())


# o roteiro principal: python-dateutil fixa no pacote (com six indireta); o requirements.txt traz tambem tzdata (adotada na tela)
# e uma linha com faixa (dita por linha, nao usada); idna e acrescentada a mao na tela
robo('conciliacao.zip', 'robo-conciliacao', ['python-dateutil==2.9.0.post0'],
     '# dependencias do robo de conciliacao\npython-dateutil==2.9.0.post0\ntzdata==2025.2\nnumpy>=2  # faixa: nao vale para o pacote\n',
     [('python-dateutil', 'dateutil'), ('six', 'six'), ('tzdata', 'tzdata'), ('idna', 'idna')])
# versao que nao existe no PyPI
robo('versao-inexistente.zip', 'robo-versao-inexistente', ['requests==99.0.0'], 'requests==99.0.0\n', [('requests', 'requests')])
# existe, mas sem wheel para Windows (so sdist e wheels de outros sistemas)
robo('sem-wheel.zip', 'robo-sem-wheel', ['uvloop==0.21.0'], 'uvloop==0.21.0\n', [('uvloop', 'uvloop')])
# sem requirements.txt e sem dependencias: o Python preparado
robo('preparado.zip', 'robo-preparado', [], None, [])
# poda do cache: requests (4 indiretas) e pytz, ~1 MiB de wheels
robo('cache.zip', 'robo-cache', ['requests==2.32.3', 'pytz==2025.2'], 'requests==2.32.3\npytz==2025.2\n',
     [('requests', 'requests'), ('urllib3', 'urllib3'), ('certifi', 'certifi'), ('idna', 'idna'), ('charset-normalizer', 'charset_normalizer'),
      ('pytz', 'pytz')])
