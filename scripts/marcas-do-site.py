#!/usr/bin/env python3
"""Leva para a carteira (banco do artifact) as marcas feitas no site do GitHub Pages.

No site, com "Marcar neste aparelho" ligado, favoritos e usados ficam guardados no aparelho.
"Enviar marcas" gera um arquivo (marcas-do-site-AAAA-MM-DD.json ou .txt) com, para cada cupom,
o valor de antes (da cópia publicada), o valor marcado (depois) e a hora (em).

Uso:
  1. Exporte o banco (ArtifactData list, collection "cupons", query {"limit": 1000}, out_dir <pasta>).
  2. python3 scripts/marcas-do-site.py <arquivo> [<arquivo>...] --banco <pasta>/cupons [--saida <dir>] [--registrar]
     - imprime o que fazer com cada marca: aplicar, já igual ou conflito (e a decisão tomada);
     - grava em <dir> (padrão: <pasta>/../marcas-do-site) um patch por cupom e writes.json para um
       "batch" do ArtifactData (sem if_version: leia as versões antes; até 50 por vez);
     - com --registrar, grava data/site/sincronizado.json com a hora da exportação mais nova: a próxima
       cópia (gerar-snapshot.py) leva "sincronizadoAte" e o site apaga do aparelho as marcas até essa hora.
     Use --registrar depois de gravar os patches no banco.
  3. Exporte o banco de novo e siga a publicação (sincronizar.py --marcas-para-arquivos etc.).

Decisões (pedido do dono, 28/11/2026; aplicação no banco autorizada no CLAUDE.md):
  - o site vence: o valor marcado no site vale, mesmo que a carteira tenha mudado depois da cópia;
  - exceto "usado vence": se a carteira e o site discordam e um dos dois diz usado, fica usado,
    com a data mais antiga.
Campo que o site não mexeu (antes == depois) fica como está na carteira.
Com vários arquivos, vale a marca mais recente de cada cupom.
"""
import argparse
import json
import pathlib
import sys

RAIZ = pathlib.Path(__file__).resolve().parent.parent
REGISTRO = RAIZ / "data" / "site" / "sincronizado.json"


def marca(d: dict) -> dict:
    """favorito, usado e usadoEm como a página compara (ausente, false e null são iguais)"""
    usado = bool(d.get("usado"))
    return {"favorito": bool(d.get("favorito")), "usado": usado, "usadoEm": (d.get("usadoEm") or None) if usado else None}


def uso(m: dict) -> tuple:
    return (m["usado"], m["usadoEm"])


def decide(banco: dict, antes: dict, depois: dict):
    """devolve (marca final, lista de (campo, situação, texto))"""
    final, notas = dict(banco), []
    if depois["favorito"] != antes["favorito"]:
        if banco["favorito"] == depois["favorito"]:
            notas.append(("favorito", "igual", ""))
        else:
            final["favorito"] = depois["favorito"]
            notas.append(("favorito", "aplicar" if banco["favorito"] == antes["favorito"] else "conflito",
                          f"{banco['favorito']} -> {depois['favorito']}" + ("" if banco["favorito"] == antes["favorito"] else " (o site vence)")))
    if uso(depois) != uso(antes):
        if uso(banco) == uso(depois):
            notas.append(("usado", "igual", ""))
        elif uso(banco) == uso(antes):
            final["usado"], final["usadoEm"] = uso(depois)
            notas.append(("usado", "aplicar", f"{uso(banco)} -> {uso(depois)}"))
        else:
            usados = [m for m in (banco, depois) if m["usado"]]
            datas = sorted(m["usadoEm"] for m in usados if m["usadoEm"])
            final["usado"], final["usadoEm"] = (True, datas[0] if datas else None) if usados else (False, None)
            notas.append(("usado", "conflito", f"carteira {uso(banco)}, site {uso(depois)} -> {uso(final)} (usado vence, data mais antiga)"))
    return final, notas


def le_arquivos(caminhos):
    marcas, exportados = {}, []
    for c in caminhos:
        d = json.loads(pathlib.Path(c).read_text(encoding="utf-8"))
        if d.get("tipo") != "cupons-em-dobro/marcas-do-site" or d.get("versao") != 1 or not isinstance(d.get("marcas"), list):
            sys.exit(f"{c}: não é um arquivo de marcas do site (versão 1)")
        exportados.append(d["exportadoEm"])
        for m in d["marcas"]:
            if m["id"] not in marcas or m["em"] > marcas[m["id"]]["em"]:
                marcas[m["id"]] = m
    return marcas, max(exportados)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("arquivos", nargs="+")
    ap.add_argument("--banco", required=True, help="pasta da exportação do banco (<pasta>/cupons)")
    ap.add_argument("--saida", help="pasta dos patches (padrão: <banco>/../marcas-do-site)")
    ap.add_argument("--registrar", action="store_true", help="grava data/site/sincronizado.json")
    ap.add_argument("--registro", default=str(REGISTRO), help=argparse.SUPPRESS)  # outro arquivo (testes)
    a = ap.parse_args()
    marcas, exportado = le_arquivos(a.arquivos)
    bancodir = pathlib.Path(a.banco)
    saida = pathlib.Path(a.saida) if a.saida else bancodir.resolve().parent / "marcas-do-site"
    patches, cont = {}, {"aplicar": 0, "igual": 0, "conflito": 0}
    print(f"{len(marcas)} marcas do site (exportação mais nova: {exportado})")
    for id_, m in sorted(marcas.items()):
        f = bancodir / f"{id_}.json"
        if not f.exists():
            print(f"  {id_}: não existe na carteira (ignorado)")
            continue
        banco = marca(json.loads(f.read_text(encoding="utf-8")))
        final, notas = decide(banco, marca(m["antes"]), marca(m["depois"]))
        for campo, sit, txt in notas:
            cont[sit] += 1
            if sit != "igual":
                print(f"  {sit:8} {m.get('nome') or id_} [{id_}] {campo}: {txt}")
        patch = {k: final[k] for k in final if final[k] != banco[k]}
        if patch:
            patches[id_] = patch
    print(f"\n{cont['aplicar']} a aplicar, {cont['conflito']} conflitos decididos, {cont['igual']} já iguais na carteira")
    saida.mkdir(parents=True, exist_ok=True)
    for old in saida.glob("*.json"):
        old.unlink()
    writes = []
    for id_, patch in patches.items():
        caminho = saida / f"{id_}.json"
        caminho.write_text(json.dumps(patch, ensure_ascii=False), encoding="utf-8")
        writes.append({"op": "update", "collection": "cupons", "doc_id": id_, "file_path": str(caminho), "if_version": None})
    (saida / "writes.json").write_text(json.dumps(writes, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(writes)} patches em {saida} (writes.json sem if_version: leia as versões antes do batch)")
    if a.registrar:
        reg = pathlib.Path(a.registro)
        atual = json.loads(reg.read_text(encoding="utf-8"))["sincronizadoAte"] if reg.exists() else ""
        if exportado > atual:
            reg.parent.mkdir(parents=True, exist_ok=True)
            reg.write_text(json.dumps({"sincronizadoAte": exportado}) + "\n", encoding="utf-8")
            print(f"data/site/sincronizado.json: sincronizadoAte = {exportado}")


if __name__ == "__main__":
    main()
