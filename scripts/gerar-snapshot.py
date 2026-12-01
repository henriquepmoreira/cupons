#!/usr/bin/env python3
"""Gera snapshot.json, a cópia somente leitura dos cupons que a página usa quando o
banco do artifact não está disponível (quem abre o link sem estar logado no claude.ai
não recebe dados do banco).

Uso:
  1. Leia o banco com ArtifactData: action "list", collection "cupons",
     query {"limit": 1000}, out_dir <pasta>. Isso cria <pasta>/cupons/<id>.json.
  2. python3 scripts/gerar-snapshot.py <pasta>/cupons <saida>/snapshot.json
  3. Publique a página com files {"snapshot.json": "<saida>/snapshot.json",
     "regras.json": "<saida>/regras.json", "geo.json": "<saida>/geo.json"}. Republicar só
     o cupons.html mantém a cópia anterior no artifact.

Também grava, na mesma pasta, geo.json compacto a partir de data/geo.json
("chave": [lat, lng, "e"|"r"|"b"|"c"], 5 casas decimais ≈ 1 m): 74 -> 52 KB.

A cópia é enxuta, como a lista que a página guarda no aparelho (enxuto() no cupons.html):
sem valores vazios (null, listas vazias e false em favorito, usado, maisUnidades e
verRegras) e sem as regras, que vão para regras.json ({id: texto}, na mesma pasta) e a
página busca em segundo plano. feriados e datasComemorativas ficam mesmo quando false
(false quer dizer "não vale").

A cópia vem do banco, e não de data/*.json, para levar favoritos e usados marcados
na página.

Se existir data/site/sincronizado.json ({"sincronizadoAte", "marcasEm"}, gravado por
scripts/marcas-do-site.py --registrar), a cópia leva os dois: o site lê da planilha só o que chegou
depois de sincronizadoAte e, em cada cupom e campo, deixa de pôr por cima da cópia a marca que não for
mais nova que marcasEm[id][F|U].

Se existir data/site/leitura.json ({"url": "<endereço /exec do planilha-leitura.gs>"}), a cópia leva
"leitura": o site lê as marcas novas por ele também em aparelhos sem o endereço de escrita. É só leitura
(o script não tem doPost) e as marcas já são públicas na cópia.
"""
import datetime
import json
import pathlib
import sys
from zoneinfo import ZoneInfo

ORDEM = {"poa-em-dobro": 0, "tour-grande-poa": 1, "canoas-em-dobro": 2}
FALSO_OPCIONAL = {"favorito", "usado", "maisUnidades", "verRegras"}


def enxuto(c: dict) -> dict:
    """O cupom sem regras e sem valores que a página trata como ausentes."""
    return {k: v for k, v in c.items()
            if k != "regras" and v is not None and v != [] and not (v is False and k in FALSO_OPCIONAL)}


RAIZ = pathlib.Path(__file__).resolve().parent.parent
PRECISAO = {"endereco": "e", "rua": "r", "bairro": "b", "cidade": "c"}


def geo_compacto(geo: dict) -> dict:
    return {k: [round(v["lat"], 5), round(v["lng"], 5), PRECISAO.get(v.get("precisao"), v.get("precisao"))] for k, v in geo.items()}


def compacto(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def main(src: str, out: str) -> None:
    cupons = []
    for f in sorted(pathlib.Path(src).glob("*.json")):
        try:
            doc = json.loads(f.read_text(encoding="utf-8"))
        except (ValueError, UnicodeDecodeError):
            doc = None
        if not isinstance(doc, dict):  # a página também ignora; o sincronizar.py avisa
            print(f"  aviso: {f} não é um documento de cupom (ignorado)", file=sys.stderr)
            continue
        doc["id"] = f.stem
        cupons.append(doc)
    if not cupons:
        sys.exit(f"nenhum cupom em {src}")
    # campo com tipo errado não derruba a publicação (a página normaliza cada cupom ao ler a cópia)
    num = lambda v: v if isinstance(v, (int, float)) and not isinstance(v, bool) else 999
    cupons.sort(key=lambda c: (ORDEM.get(c.get("programa"), 9) if isinstance(c.get("programa"), str) else 9, num(c.get("ordem")) or 999))
    saida = pathlib.Path(out)
    regras = {c["id"]: c["regras"] for c in cupons if isinstance(c.get("regras"), str) and c["regras"]}
    # dia em Porto Alegre: a sessão roda em UTC, e depois das 21h a data UTC já é a de amanhã
    data = {"geradoEm": datetime.datetime.now(ZoneInfo("America/Sao_Paulo")).date().isoformat(), "regras": "regras.json"}
    sinc = RAIZ / "data" / "site" / "sincronizado.json"
    if sinc.exists():
        reg = json.loads(sinc.read_text(encoding="utf-8"))
        data["sincronizadoAte"] = reg["sincronizadoAte"]
        if reg.get("marcasEm"):
            data["marcasEm"] = reg["marcasEm"]
    leitura = RAIZ / "data" / "site" / "leitura.json"
    if leitura.exists():
        data["leitura"] = json.loads(leitura.read_text(encoding="utf-8"))["url"]
    data["cupons"] = [enxuto(c) for c in cupons]
    saida.parent.mkdir(parents=True, exist_ok=True)  # pasta de saída nova (antes: traceback)
    saida.write_text(compacto(data), encoding="utf-8")
    (saida.parent / "regras.json").write_text(compacto(regras), encoding="utf-8")
    geo = json.loads((RAIZ / "data" / "geo.json").read_text(encoding="utf-8"))
    (saida.parent / "geo.json").write_text(compacto(geo_compacto(geo)), encoding="utf-8")
    print(f"{len(cupons)} cupons em {saida} ({saida.stat().st_size // 1024} KB) e {len(regras)} regras em "
          f"{saida.parent / 'regras.json'} ({(saida.parent / 'regras.json').stat().st_size // 1024} KB); "
          f"geo.json com {len(geo)} endereços ({(saida.parent / 'geo.json').stat().st_size // 1024} KB)")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
