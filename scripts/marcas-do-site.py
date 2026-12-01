#!/usr/bin/env python3
"""Leva para a carteira (banco do artifact) as marcas feitas no site do GitHub Pages.

Cada toque no site (favorito, usado) é uma linha {em, id, nome, antes, depois}: a hora da marca e o
valor do cupom logo antes e logo depois do toque. As linhas chegam de dois jeitos:
  - a aba "marcas" da planilha do site (scripts/site/PLANILHA.md), como o conector Google Sheets a
    devolve: get_values, range "marcas!A2:G" -> {"values": [[em, id, nome, antes, depois, aparelho,
    recebido], ...]} (ou só a lista), salva num .json. "recebido" é a hora em que a linha chegou à planilha;
  - o arquivo do "Enviar marcas" (marcas-do-site-AAAA-MM-DD.json/.txt): versão 2 com as linhas; a versão 1
    (uma marca por cupom) também serve. Nele, "recebido" é a hora da exportação.

Junção (a mesma da carteira e do site, em cupons.html): por cupom e por campo -- favorito (F) e usado com a
data (U) --, vale a linha mais recente (maior "em") que mudou o campo, se for mais nova que a hora que já vale
para esse campo (aplicados). Repetidas não mudam nada. Decisão contra o banco (pedido do dono, 28/11/2026;
aplicação no banco autorizada no CLAUDE.md):
  - banco igual ao "depois": nada a fazer; igual ao "antes": aplica;
  - diferente dos dois (a carteira mudou o campo): o site vence no favorito; no usado, usado vence, com a
    data mais antiga.

Linhas com aparelho "carteira" (marcas feitas na própria carteira, que ela anota na planilha) não passam pela
decisão acima: o banco já as tem. Servem para conferir o banco (como a carteira faz ao ler a planilha): se, num
campo, a hora no cupom (emF/emU) é menor que a da linha mais nova de uma carteira, o banco ficou para trás (duas
carteiras gravando juntas) e a marca dessa linha é aplicada.

Decisão contra o banco exportado como ele está: valem as linhas mais novas que a hora no cupom (emF/emU). As
horas já decididas (registro e o "aplicados" da carteira, --site) só barram linhas MAIS VELHAS que elas; a mesma
linha é decidida de novo, porque a carteira anota antes de o banco confirmar e o banco pode ter recuado depois
(gravação concorrente de outra carteira com hora menor). Sem mudança, dá "igual". Mesma hora: vence o maior valor
no texto (chave). As linhas da planilha e as dos arquivos do "Enviar marcas" entram todas: uma linha velha reenviada
perde para a hora que o campo já tem. Antes, as dos arquivos eram cortadas pelo sincronizadoAte do registro (a hora
da exportação mais nova já aplicada); com dois aparelhos, o arquivo do outro, exportado antes, era descartado em
silêncio ("0 a aplicar") se chegasse depois. --desde (dado à mão) ainda corta as dos arquivos. Linhas fora das regras
do Apps Script (editadas à mão: sim/não em texto, hora em outro formato, JSON quebrado) são ignoradas.

Uso:
  1. Exporte o banco (ArtifactData list, collection "cupons", query {"limit": 1000}, out_dir <pasta>) e o
     documento data/users/me/site (ArtifactData get, out_dir) quando a planilha estiver ligada.
  2. python3 scripts/marcas-do-site.py <arquivo>... --banco <pasta>/cupons [--site <site.json>] [--registrar]
     - imprime o que aplicar e os conflitos já decididos;
     - grava em <pasta>/../marcas-do-site (ou --saida) um patch por cupom, writes.json (para um "batch",
       sem if_version: leia as versões antes) e site.json ({aplicadoAte, aplicados}, para um "update" do
       documento data/users/me/site, se ele existir);
     - com --registrar, grava data/site/sincronizado.json ({sincronizadoAte, marcasEm}): a próxima cópia
       (gerar-snapshot.py) leva os dois, e o site deixa de pôr por cima dela o que ela já tem.
     Rode com --registrar depois de gravar os patches.
  3. Exporte o banco de novo e siga a publicação (sincronizar.py --marcas-para-arquivos etc.).
"""
import argparse
import json
import pathlib
import re
import sys

RAIZ = pathlib.Path(__file__).resolve().parent.parent
REGISTRO = RAIZ / "data" / "site" / "sincronizado.json"
GRUPOS = {"F": ("favorito",), "U": ("usado", "usadoEm")}
NOME_G = {"F": "favorito", "U": "usado"}


def marca(d) -> dict:
    """favorito, usado e usadoEm como a página compara (ausente, false e null são iguais; como no normaliza() da
    página, um valor de outro tipo vale como ausente)"""
    d = d if isinstance(d, dict) else {}
    usado = d.get("usado") is True
    em = d.get("usadoEm")
    return {"favorito": d.get("favorito") is True, "usado": usado,
            "usadoEm": em if usado and isinstance(em, str) and re.fullmatch(r"\d{4}-\d\d-\d\d", em) else None}


def le_doc(f) -> dict:
    """Um cupom exportado; arquivo que não é JSON ou não é objeto vale como vazio (o sincronizar.py avisa)."""
    try:
        d = json.loads(pathlib.Path(f).read_text(encoding="utf-8"))
    except (ValueError, UnicodeDecodeError, OSError):
        return {}
    return d if isinstance(d, dict) else {}


def valor(m: dict, g: str) -> dict:
    return {k: m[k] for k in GRUPOS[g]}


def mudou(a: dict, d: dict, g: str) -> bool:
    return valor(a, g) != valor(d, g)


# as mesmas regras da página (linhaDe) e do Apps Script ao gravar: a planilha pode ser editada à mão, e uma célula
# "5" valia como "sem marca", uma hora "lixo" (maior que qualquer data no texto) vencia tudo e virava o corte
ISO_MS = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z")
DIA = re.compile(r"\d{4}-\d\d-\d\d")


def iso_ok(t) -> bool:
    return isinstance(t, str) and ISO_MS.fullmatch(t) is not None


def marca_ok(m) -> bool:
    return (isinstance(m, dict) and isinstance(m.get("favorito"), bool) and isinstance(m.get("usado"), bool)
            and "usadoEm" in m and (m["usadoEm"] is None or (isinstance(m["usadoEm"], str) and DIA.fullmatch(m["usadoEm"]) is not None)))


def linha(em, id_, nome, antes, depois, recebido, aparelho=""):
    if not iso_ok(em) or not isinstance(id_, str) or not id_ or not marca_ok(antes) or not marca_ok(depois):
        return None
    if recebido and not iso_ok(recebido):  # chegada estragada: a linha não conta (vazia: linhas da versão 74)
        return None
    return {"em": em, "id": id_, "nome": nome, "antes": marca(antes), "depois": marca(depois), "recebido": recebido or em, "aparelho": aparelho}


def da_planilha(linhas):
    """linhas da aba "marcas" (em, id, nome, antes, depois[, aparelho[, recebido]])"""
    out = []
    for l in linhas:
        if len(l) < 5 or not l[0] or l[0] == "em":
            continue
        try:
            x = linha(l[0], l[1], l[2], json.loads(l[3]), json.loads(l[4]), l[6] if len(l) > 6 else "", l[5] if len(l) > 5 else "")
        except (ValueError, TypeError):
            x = None
        if x:
            x["planilha"] = True
            out.append(x)
        else:
            print(f"  linha ignorada (inválida): {l[:2]}")
    return out


def le_arquivos(caminhos):
    linhas = []
    for c in caminhos:
        d = json.loads(pathlib.Path(c).read_text(encoding="utf-8"))
        if isinstance(d, list) or (isinstance(d, dict) and isinstance(d.get("values"), list)):
            linhas += da_planilha(d if isinstance(d, list) else d["values"])
        elif isinstance(d, dict) and d.get("tipo") == "cupons-em-dobro/marcas-do-site" and d.get("versao") in (1, 2) and isinstance(d.get("marcas"), list):
            for m in d["marcas"]:
                x = linha(m.get("em"), m.get("id"), m.get("nome"), m.get("antes"), m.get("depois"), d.get("exportadoEm"))
                if x:
                    linhas.append(x)
        else:
            sys.exit(f"{c}: não é um arquivo de marcas do site nem a aba da planilha")
    return linhas


def chave(m: dict, g: str) -> str:
    """o mesmo texto que JSON.stringify(valorDe(m, g)) na página"""
    return json.dumps(valor(m, g), ensure_ascii=False, separators=(",", ":"))


def vencedoras(linhas, aplicados):
    """{(id, g): linha} com a linha mais recente que mudou o campo e é mais nova que aplicados[id][g]"""
    v = {}
    for l in linhas:
        for g in GRUPOS:
            if not mudou(l["antes"], l["depois"], g) or l["em"] <= aplicados.get(l["id"], {}).get(g, ""):
                continue
            o = v.get((l["id"], g))
            # mesma hora (duas carteiras): vence o maior valor no texto, como em cupons.html (chaveV)
            if o is None or l["em"] > o["em"] or (l["em"] == o["em"] and chave(l["depois"], g) > chave(o["depois"], g)):
                v[(l["id"], g)] = l
    return v


def decide(b: dict, a: dict, d: dict, g: str):
    """(valor novo ou None, situação)"""
    if valor(b, g) == valor(d, g):
        return None, "igual"
    if valor(b, g) == valor(a, g):
        return valor(d, g), "aplicar"
    if g == "F":
        return valor(d, g), "conflito"
    usados = [m for m in (b, d) if m["usado"]]
    datas = sorted(m["usadoEm"] for m in usados if m["usadoEm"])
    f = {"usado": bool(usados), "usadoEm": (datas[0] if datas else None) if usados else None}
    return (None if f == valor(b, g) else f), "conflito"


def le_json(p):
    p = pathlib.Path(p)
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("arquivos", nargs="*")
    ap.add_argument("--banco", required=True, help="pasta da exportação do banco (<pasta>/cupons)")
    ap.add_argument("--site", help="documento data/users/me/site exportado ({planilha, aplicadoAte, aplicados})")
    ap.add_argument("--saida", help="pasta dos patches (padrão: <banco>/../marcas-do-site)")
    ap.add_argument("--registrar", action="store_true", help="grava data/site/sincronizado.json")
    ap.add_argument("--registro", default=str(REGISTRO), help=argparse.SUPPRESS)  # outro arquivo (testes)
    ap.add_argument("--desde", help="arquivos do Enviar marcas: só linhas exportadas depois desta hora (padrão: todas)")
    a = ap.parse_args()
    reg = le_json(a.registro)
    site = le_json(a.site) if a.site else {}
    site = site.get("data", site)  # a exportação do ArtifactData pode vir com o documento em "data"
    desde = reg.get("sincronizadoAte", "")  # até onde o registro já chegou (só anda para frente)
    corte = a.desde or ""  # arquivos: sem corte por padrão (ver o começo)
    bancodir = pathlib.Path(a.banco)
    saida = pathlib.Path(a.saida) if a.saida else bancodir.resolve().parent / "marcas-do-site"

    def junta(dst, fonte):
        for id_, gs in (fonte or {}).items():
            for g, em in gs.items():
                if isinstance(em, str) and em > dst.setdefault(id_, {}).get(g, ""):
                    dst[id_][g] = em

    # base: a hora de cada campo no próprio cupom exportado (emF, emU; marcaEm na versão 78). Valem as linhas mais novas
    # que ela, decididas contra o banco como ele está (sem mudança, dão "igual").
    base = {}
    for f in bancodir.glob("*.json"):
        doc = le_doc(f)
        me = doc.get("marcaEm") if isinstance(doc.get("marcaEm"), dict) else {}
        base[f.stem] = {g: max([e for e in (doc.get("em" + g), me.get(g)) if isinstance(e, str)] or [""]) for g in GRUPOS}
    # barreira: horas de linhas já decididas (registro e documento da carteira); barram só as linhas MAIS VELHAS que
    # elas. A mesma linha é decidida de novo: a carteira anota antes de o banco confirmar, e o banco pode ter recuado
    # depois (gravação concorrente de outra carteira com hora menor), como na página.
    barreira = {}
    junta(barreira, reg.get("marcasEm", {}))
    junta(barreira, site.get("aplicados", {}))
    todas = le_arquivos(a.arquivos)
    # todas as da planilha (ela é lida inteira) e as dos arquivos (com --desde, só as exportadas depois dele)
    linhas = [l for l in todas if l["aparelho"] != "carteira" and (l.get("planilha") or l["recebido"] > corte)]
    da_carteira = [l for l in todas if l["aparelho"] == "carteira"]
    chegou = max([desde] + [l["recebido"] for l in linhas if l["recebido"] > desde])
    print(f"{len(linhas)} linhas do site ({sum(1 for l in linhas if l['recebido'] > desde)} chegaram depois de {desde or 'o começo'})")
    patches, cont = {}, {"aplicar": 0, "igual": 0, "conflito": 0}
    atual = {}

    def doc_atual(id_):
        if id_ not in atual:
            atual[id_] = marca(le_doc(bancodir / f"{id_}.json"))
        return atual[id_]

    # conferência: linhas das carteiras mais novas que a hora gravada no cupom
    for (id_, g), l in sorted(vencedoras(da_carteira, {}).items(), key=lambda kv: kv[1]["em"]):
        if not (bancodir / f"{id_}.json").exists():
            continue
        b = base.get(id_, {}).get(g, "")
        if l["em"] < b or (l["em"] == b and chave(l["depois"], g) <= chave(doc_atual(id_), g)):
            continue  # o banco tem a mesma ou uma mais nova
        if valor(doc_atual(id_), g) != valor(l["depois"], g):
            novo = valor(l["depois"], g)
            print(f"  conferir {l.get('nome') or id_} [{id_}] {NOME_G[g]}: banco {valor(atual[id_], g)} ficou para trás de uma carteira -> {novo}")
            atual[id_].update(novo)
            patches.setdefault(id_, {}).update(novo)
            patches[id_]["em" + g] = l["em"]
            base.setdefault(id_, {})[g] = l["em"]
        junta(barreira, {id_: {g: l["em"]}})
    for (id_, g), l in sorted(vencedoras(linhas, base).items(), key=lambda kv: kv[1]["em"]):
        if l["em"] < barreira.get(id_, {}).get(g, ""):
            continue
        if not (bancodir / f"{id_}.json").exists():
            print(f"  {id_}: não existe na carteira (ignorado)")
            continue
        novo, sit = decide(doc_atual(id_), l["antes"], l["depois"], g)
        junta(barreira, {id_: {g: l["em"]}})
        cont[sit] += 1
        if novo:
            if sit == "conflito":
                print(f"  conflito {l.get('nome') or id_} [{id_}] {NOME_G[g]}: carteira {valor(atual[id_], g)}, site {valor(l['depois'], g)} -> {novo}"
                      + (" (o site vence)" if g == "F" else " (usado vence, data mais antiga)"))
            else:
                print(f"  aplicar  {l.get('nome') or id_} [{id_}] {NOME_G[g]}: {valor(atual[id_], g)} -> {novo}")
            atual[id_].update(novo)
            patches.setdefault(id_, {}).update(novo)
            patches[id_]["em" + g] = l["em"]  # a hora da marca vai no cupom (emF, emU), como a carteira grava
            base.setdefault(id_, {})[g] = l["em"]
    aplicados = {}
    junta(aplicados, {k: {g: e for g, e in v.items() if e} for k, v in base.items()})
    junta(aplicados, barreira)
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
    # o documento da carteira só anda para frente: junta o que ela já tinha com o que este script decidiu
    doc_aplic = json.loads(json.dumps(site.get("aplicados", {})))
    for id_, gs in aplicados.items():
        for g, em in gs.items():
            if em > doc_aplic.setdefault(id_, {}).get(g, ""):
                doc_aplic[id_][g] = em
    doc_ate = max(chegou, site.get("aplicadoAte", ""))
    (saida / "site.json").write_text(json.dumps({"aplicadoAte": doc_ate, "aplicados": doc_aplic}, ensure_ascii=False), encoding="utf-8")
    print(f"{len(writes)} patches em {saida} (writes.json sem if_version: leia as versões antes do batch); site.json para data/users/me/site")
    if a.registrar:
        r = pathlib.Path(a.registro)
        r.parent.mkdir(parents=True, exist_ok=True)
        r.write_text(json.dumps({"sincronizadoAte": chegou, "marcasEm": aplicados}, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
        print(f"{r}: sincronizadoAte = {chegou}, {len(aplicados)} cupons em marcasEm")


if __name__ == "__main__":
    main()
