#!/usr/bin/env python3
"""Compara o banco do artifact com data/*.json e prepara a sincronização nos dois sentidos.

Quem manda em cada campo:
  - favorito, usado, usadoEm: a página (banco) -> vão para os arquivos com --marcas-para-arquivos;
  - todo o resto: os arquivos (data/*.json) -> viram patches de "update" para o banco.

Uso:
  1. Exporte o banco: ArtifactData action "list", collection "cupons", query {"limit": 1000},
     out_dir <pasta>  (cria <pasta>/cupons/<id>.json).
  2. python3 scripts/sincronizar.py <pasta>/cupons [--marcas-para-arquivos] [--saida <dir>]
     - imprime as diferenças;
     - com --marcas-para-arquivos, grava favorito/usado/usadoEm do banco nos data/*.json
       (no formato de um cupom por linha);
     - grava em <dir> (padrão: <pasta>/../sincronizar) um patch por cupom (<id>.json, só os
       campos que mudam) e writes.json, a lista para um "batch" do ArtifactData.
  3. Para gravar: leia a versão atual de cada cupom de writes.json (ArtifactData "get";
     a exportação não traz versões), ponha "if_version" em cada entrada e rode o batch
     (até 50 por vez). Nunca use "set" num cupom que já existe.

Cupons que existem só nos arquivos são novos: crie com scripts/gerar-seed.py. Cupons que
existem só no banco são listados para conferência (não são apagados). Campo que saiu de um cupom
do arquivo vira {"__delete__": true} no patch (o update do ArtifactData apaga o campo).
"""
import argparse
import datetime
import glob
import json
import pathlib
import re
import sys

RAIZ = pathlib.Path(__file__).resolve().parent.parent
MARCAS = ("favorito", "usado", "usadoEm")
IGNORAR = {"slug", "programa", "marcaEm", "emF", "emU"}  # o slug vira o id; programa vem do arquivo; emF/emU (e o marcaEm antigo): hora de cada marca (só no banco)


def salva(path, d):
    """mesmo formato dos data/*.json: um cupom por linha"""
    lines = ",\n".join("    " + json.dumps(c, ensure_ascii=False).replace('{"', '{ "').replace('}', ' }') for c in d["cupons"])
    head = {k: v for k, v in d.items() if k != "cupons"}
    out = "{\n" + "".join(f"  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)},\n" for k, v in head.items()) + '  "cupons": [\n' + lines + "\n  ]\n}\n"
    pathlib.Path(path).write_text(out, encoding="utf-8")


def le_doc(f):
    """Um documento exportado; arquivo que não é JSON ou não é um objeto é avisado e ignorado."""
    try:
        d = json.loads(pathlib.Path(f).read_text(encoding="utf-8"))
    except (ValueError, UnicodeDecodeError):
        d = None
    if not isinstance(d, dict):
        print(f"  aviso: {f} não é um documento de cupom (ignorado)")
        return None
    return d


def marca_ok(k, v):
    """favorito/usado são sim/não e usadoEm é AAAA-MM-DD (ou nada): marca de outro tipo não vai para os arquivos."""
    if v is None:
        return True
    if k in ("favorito", "usado"):
        return isinstance(v, bool)
    if not (isinstance(v, str) and re.fullmatch(r"\d{4}-\d\d-\d\d", v)):
        return False
    try:
        datetime.date.fromisoformat(v)  # data que existe (2026-13-45 não)
    except ValueError:
        return False
    return True


def vazio(v):
    return v is None or v is False


def igual(campo, a, b):
    # no arquivo, usado/usadoEm/pendente só aparecem quando têm valor; no banco vêm false/null
    if campo in ("usado", "usadoEm", "pendente") and vazio(a) and vazio(b):
        return True
    return a == b


APAGA = {"__delete__": True}


def valor_patch(novo, velho):
    """Valor de um campo no patch. Objeto (horarios, unidade): vai inteiro, com {"__delete__": true} nas chaves que
    saíram do arquivo. Assim vale com o update trocando o objeto inteiro ou juntando por dentro (com a junção, um dia
    tirado de horarios ficaria no banco, e dia que falta quer dizer que o cupom não vale nesse dia)."""
    if not (isinstance(novo, dict) and isinstance(velho, dict)):
        return novo
    out = {k: valor_patch(v, velho.get(k)) for k, v in novo.items()}
    for k in velho:
        if k not in novo:
            out[k] = dict(APAGA)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("banco", help="pasta com <id>.json exportados do banco")
    ap.add_argument("--marcas-para-arquivos", action="store_true", help="grava favorito/usado/usadoEm do banco nos data/*.json")
    ap.add_argument("--saida", help="pasta dos patches (padrão: <banco>/../sincronizar)")
    ap.add_argument("--dados", default=str(RAIZ / "data"), help="pasta dos <programa>.json (padrão: data/)")
    a = ap.parse_args()

    banco = {pathlib.Path(f).stem: d for f in glob.glob(str(pathlib.Path(a.banco) / "*.json")) if (d := le_doc(f)) is not None}
    if not banco:
        sys.exit(f"nenhum documento em {a.banco}")
    saida = pathlib.Path(a.saida) if a.saida else pathlib.Path(a.banco).resolve().parent / "sincronizar"

    arquivos, vistos, patches, marcas, invalidas = {}, set(), {}, [], []
    for f in sorted(glob.glob(str(pathlib.Path(a.dados) / "*.json"))):
        if f.endswith("geo.json"):
            continue
        d = json.loads(pathlib.Path(f).read_text(encoding="utf-8"))
        arquivos[f] = d
        for c in d["cupons"]:
            id_ = f"{d['programa']}--{c['slug']}"
            vistos.add(id_)
            b = banco.get(id_)
            if b is None:
                print(f"SÓ NO ARQUIVO (cupom novo, use gerar-seed.py): {id_}")
                continue
            for k in MARCAS:
                if not marca_ok(k, b.get(k)):
                    invalidas.append((id_, k, b.get(k)))
                    continue
                if not igual(k, c.get(k), b.get(k)):
                    marcas.append((id_, k, c.get(k), b.get(k)))
                    if a.marcas_para_arquivos:
                        if k in ("usado", "usadoEm") and vazio(b.get(k)):
                            c.pop(k, None)  # o arquivo só guarda usado quando é true
                        else:
                            c[k] = b.get(k)
            patch = {}
            for k in set(c) | set(b):
                if k in IGNORAR or k in MARCAS:
                    continue
                if k not in c:
                    # campo que saiu do arquivo sai do banco (antes só avisava, e a página continuava mostrando);
                    # pendente: o seed cria e o arquivo omite
                    if k != "pendente" and b.get(k) is not None:
                        print(f"  {id_}: campo '{k}' saiu do arquivo: apagado no banco")
                        patch[k] = dict(APAGA)
                    continue
                if not igual(k, c.get(k), b.get(k)):
                    patch[k] = valor_patch(c[k], b.get(k))
            if patch:
                patches[id_] = patch

    for id_ in sorted(set(banco) - vistos):
        print(f"SÓ NO BANCO (confira): {id_}")

    print(f"\nMarcas diferentes (banco -> arquivo): {len(marcas)}")
    for id_, k, arq, bd in marcas:
        print(f"  {id_}: {k} arquivo={arq!r} banco={bd!r}")
    if invalidas:
        print(f"\nMARCAS COM TIPO ERRADO NO BANCO (não vão para os arquivos; corrija no banco): {len(invalidas)}")
        for id_, k, bd in invalidas:
            print(f"  {id_}: {k} banco={bd!r}")
    if a.marcas_para_arquivos and marcas:
        for f, d in arquivos.items():
            salva(f, d)
        print("  gravadas nos data/*.json")

    print(f"\nCupons com campos a gravar no banco (arquivo -> banco): {len(patches)}")
    saida.mkdir(parents=True, exist_ok=True)
    for old in saida.glob("*.json"):
        old.unlink()
    writes = []
    for id_, p in sorted(patches.items()):
        print(f"  {id_}: {', '.join(sorted(p))}")
        caminho = saida / f"{id_}.json"
        caminho.write_text(json.dumps(p, ensure_ascii=False, indent=1), encoding="utf-8")
        writes.append({"op": "update", "collection": "cupons", "doc_id": id_, "file_path": str(caminho), "if_version": None})
    (saida / "writes.json").write_text(json.dumps(writes, ensure_ascii=False, indent=1), encoding="utf-8")
    if writes:
        print(f"\n{len(writes)} patches em {saida} (writes.json sem if_version: leia as versões antes do batch)")
    elif not invalidas:
        print("\nBanco e arquivos iguais nos campos que vêm dos arquivos.")


if __name__ == "__main__":
    main()
