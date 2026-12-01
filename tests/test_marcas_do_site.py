"""Testes do scripts/marcas-do-site.py (marcas do site levadas à carteira).

Rode da raiz do repositório: python3 -m unittest tests/test_marcas_do_site.py
"""
import importlib.util
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

RAIZ = pathlib.Path(__file__).resolve().parent.parent
SCRIPT = RAIZ / "scripts" / "marcas-do-site.py"
_spec = importlib.util.spec_from_file_location("marcas_do_site", SCRIPT)
mds = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mds)

N = {"favorito": False, "usado": False, "usadoEm": None}


def m(**kw):
    return {**N, **kw}


def L(em, id_, antes, depois, recebido=None):
    return {"em": em, "id": id_, "nome": id_, "antes": m(**antes), "depois": m(**depois), "recebido": recebido or em}


class Decide(unittest.TestCase):
    def test_aplica_igual_e_conflitos(self):
        self.assertEqual(mds.decide(m(), m(), m(favorito=True), "F"), ({"favorito": True}, "aplicar"))
        self.assertEqual(mds.decide(m(favorito=True), m(), m(favorito=True), "F"), (None, "igual"))
        # o site vence no favorito (com sim/não só acontece se o "antes" do site já era velho)
        self.assertEqual(mds.decide(m(usado=True, usadoEm="2026-11-27"), m(), m(usado=True, usadoEm="2026-11-28"), "U"),
                         (None, "conflito"), "usado vence com a data mais antiga: fica a da carteira")
        self.assertEqual(mds.decide(m(usado=True, usadoEm="2026-11-29"), m(usado=True, usadoEm="2026-11-20"), m(), "U"),
                         (None, "conflito"), "o site voltou para disponível, mas a carteira marcou outro uso: usado vence")
        self.assertEqual(mds.decide(m(usado=True, usadoEm="2026-11-29"), m(), m(usado=True, usadoEm="2026-11-25"), "U"),
                         ({"usado": True, "usadoEm": "2026-11-25"}, "conflito"))


class Juncao(unittest.TestCase):
    def test_por_campo_o_ultimo_que_mudou_vence(self):
        # A favorita às 10h; B, sem ter visto, marca como usado às 11h: a linha de B não apaga o favorito de A
        v = mds.vencedoras([L("10", "x", {}, {"favorito": True}), L("11", "x", {}, {"usado": True, "usadoEm": "2026-11-29"})], {})
        self.assertEqual(sorted(v), [("x", "F"), ("x", "U")])
        self.assertEqual(v[("x", "F")]["em"], "10")

    def test_antes_de_cada_toque(self):
        # favoritou e desfavoritou: a última linha (antes favorito, depois não) vence
        v = mds.vencedoras([L("10", "x", {}, {"favorito": True}), L("12", "x", {"favorito": True}, {})], {})
        self.assertEqual(v[("x", "F")]["depois"]["favorito"], False)

    def test_marca_velha_e_repetidas(self):
        linhas = [L("09", "x", {}, {"favorito": True}, recebido="20"), L("12", "y", {}, {"favorito": True}), L("12", "y", {}, {"favorito": True})]
        v = mds.vencedoras(linhas, {"x": {"F": "10"}})
        self.assertNotIn(("x", "F"), v, "mais velha que a hora que já vale no campo")
        self.assertEqual(v[("y", "F")]["em"], "12")


def roda(t, *args):
    return subprocess.run([sys.executable, str(SCRIPT), *map(str, args)], capture_output=True, text=True, check=True, cwd=t)


class Script(unittest.TestCase):
    def setUp(self):
        self._t = tempfile.TemporaryDirectory()
        self.t = pathlib.Path(self._t.name)
        self.banco = self.t / "banco" / "cupons"
        self.banco.mkdir(parents=True)
        for id_ in ("poa--a", "poa--b", "poa--c"):
            (self.banco / f"{id_}.json").write_text(json.dumps({"nome": id_, "favorito": False, "usado": False, "usadoEm": None}))
        self.reg = self.t / "sinc.json"

    def tearDown(self):
        self._t.cleanup()

    def saida(self, nome):
        return json.loads((self.t / "banco" / "marcas-do-site" / nome).read_text())

    def test_planilha_corta_pela_chegada(self):
        j = json.dumps
        valores = {"range": "marcas!A2:G", "values": [
            # chegou antes do corte: já está na carteira
            ["2026-11-28T09:00:00.000Z", "poa--b", "B", j(m()), j(m(favorito=True)), "ab", "2026-11-28T09:00:01.000Z"],
            # marcada cedo num aparelho sem rede, chegou depois do corte: entra
            ["2026-11-28T08:00:00.000Z", "poa--c", "C", j(m()), j(m(usado=True, usadoEm="2026-11-28")), "cd", "2026-11-28T11:00:00.000Z"],
            ["2026-11-28T19:00:00.000Z", "poa--a", "A", j(m()), j(m(favorito=True)), "ab", "2026-11-28T19:00:01.000Z"],
            ["2026-11-28T19:05:00.000Z", "poa--a", "A", j(m(favorito=True)), j(m(favorito=True, usado=True, usadoEm="2026-11-28")), "ab", "2026-11-28T19:05:01.000Z"],
            ["x", "quebrada"],
        ]}
        (self.t / "aba.json").write_text(j(valores))
        # b já está na carteira (com a hora no cupom, como ela grava)
        (self.banco / "poa--b.json").write_text(j({"nome": "B", "favorito": True, "usado": False, "usadoEm": None, "emF": "2026-11-28T09:00:00.000Z"}))
        (self.t / "site.json").write_text(j({"planilha": "P", "aplicadoAte": "2026-11-28T10:00:00.000Z", "aplicados": {"poa--b": {"F": "2026-11-28T09:00:00.000Z"}}}))
        r = roda(self.t, self.t / "aba.json", "--banco", self.banco, "--site", self.t / "site.json", "--registrar", "--registro", self.reg)
        writes = {w["doc_id"]: json.loads(pathlib.Path(w["file_path"]).read_text()) for w in self.saida("writes.json")}
        self.assertEqual(writes, {"poa--a": {"favorito": True, "usado": True, "usadoEm": "2026-11-28", "emF": "2026-11-28T19:00:00.000Z", "emU": "2026-11-28T19:05:00.000Z"},
                                  "poa--c": {"usado": True, "usadoEm": "2026-11-28", "emU": "2026-11-28T08:00:00.000Z"}}, r.stdout)
        site = self.saida("site.json")
        self.assertEqual(site["aplicadoAte"], "2026-11-28T19:05:01.000Z")
        self.assertEqual(site["aplicados"]["poa--a"], {"F": "2026-11-28T19:00:00.000Z", "U": "2026-11-28T19:05:00.000Z"})
        self.assertEqual(site["aplicados"]["poa--b"], {"F": "2026-11-28T09:00:00.000Z"})
        reg = json.loads(self.reg.read_text())
        self.assertEqual(reg["sincronizadoAte"], "2026-11-28T19:05:01.000Z")
        self.assertEqual(reg["marcasEm"], site["aplicados"])

    def test_hora_no_cupom_barra_marca_mais_velha(self):
        # a carteira desfavoritou a às 20:00 (marcaEm no cupom); uma marca do site das 19:00 que chega agora perde
        (self.banco / "poa--a.json").write_text(json.dumps({"nome": "A", "favorito": False, "usado": False, "usadoEm": None, "marcaEm": {"F": "2026-11-28T20:00:00.000Z"}}))
        j = json.dumps
        (self.t / "aba.json").write_text(j({"values": [["2026-11-28T19:00:00.000Z", "poa--a", "A", j(m()), j(m(favorito=True)), "ab", "2026-11-28T21:00:00.000Z"]]}))
        roda(self.t, self.t / "aba.json", "--banco", self.banco, "--registro", self.reg)
        self.assertEqual(self.saida("writes.json"), [])
        self.assertEqual(self.saida("site.json")["aplicados"]["poa--a"], {"F": "2026-11-28T20:00:00.000Z"})

    def test_hora_em_emF_tambem_barra(self):
        (self.banco / "poa--a.json").write_text(json.dumps({"nome": "A", "favorito": False, "usado": False, "usadoEm": None, "emF": "2026-11-28T20:00:00.000Z"}))
        j = json.dumps
        (self.t / "aba.json").write_text(j({"values": [["2026-11-28T19:00:00.000Z", "poa--a", "A", j(m()), j(m(favorito=True)), "ab", "2026-11-28T21:00:00.000Z"]]}))
        roda(self.t, self.t / "aba.json", "--banco", self.banco, "--registro", self.reg)
        self.assertEqual(self.saida("writes.json"), [])

    def test_pula_as_linhas_da_carteira(self):
        # o banco já tem a marca da carteira (sem a hora, como nas versões antigas): nada a decidir nem a conferir
        (self.banco / "poa--a.json").write_text(json.dumps({"nome": "A", "favorito": True, "usado": False, "usadoEm": None}))
        j = json.dumps
        (self.t / "aba.json").write_text(j({"values": [
            ["2026-11-28T19:00:00.000Z", "poa--a", "A", j(m()), j(m(favorito=True)), "carteira", "2099-01-01T00:00:00.000Z"],
            ["2026-11-28T19:01:00.000Z", "poa--b", "B", j(m()), j(m(favorito=True)), "ab", "2026-11-28T19:01:01.000Z"],
        ]}))
        roda(self.t, self.t / "aba.json", "--banco", self.banco, "--registrar", "--registro", self.reg)
        self.assertEqual([w["doc_id"] for w in self.saida("writes.json")], ["poa--b"])
        self.assertEqual(json.loads(self.reg.read_text())["sincronizadoAte"], "2026-11-28T19:01:01.000Z", "a hora da carteira não entra no corte")

    def test_confere_o_banco_pelas_linhas_da_carteira(self):
        # a: no banco ficou a gravação mais velha (emU 10:00) de duas carteiras; a linha das 10:01 desmarcou
        (self.banco / "poa--a.json").write_text(json.dumps({"nome": "A", "favorito": False, "usado": True, "usadoEm": "2026-11-28", "emU": "2026-11-28T10:00:00.000Z"}))
        (self.banco / "poa--b.json").write_text(json.dumps({"nome": "B", "favorito": True, "usado": False, "usadoEm": None, "emF": "2026-11-28T10:05:00.000Z"}))
        j = json.dumps
        (self.t / "aba.json").write_text(j({"values": [
            ["2026-11-28T10:00:00.000Z", "poa--a", "A", j(m()), j(m(usado=True, usadoEm="2026-11-28")), "carteira", "2026-11-28T10:00:01.000Z"],
            ["2026-11-28T10:01:00.000Z", "poa--a", "A", j(m(usado=True, usadoEm="2026-11-28")), j(m()), "carteira", "2026-11-28T10:01:01.000Z"],
            # b: linha mais velha que a hora no cupom, nada a fazer
            ["2026-11-28T10:02:00.000Z", "poa--b", "B", j(m(favorito=True)), j(m()), "carteira", "2026-11-28T10:02:01.000Z"],
        ]}))
        roda(self.t, self.t / "aba.json", "--banco", self.banco, "--registro", self.reg)
        writes = {w["doc_id"]: json.loads(pathlib.Path(w["file_path"]).read_text()) for w in self.saida("writes.json")}
        self.assertEqual(writes, {"poa--a": {"usado": False, "usadoEm": None, "emU": "2026-11-28T10:01:00.000Z"}})

    def test_aplicados_da_carteira_sem_o_banco_nao_valem(self):
        # a carteira pediu a gravação (e já anotou em aplicados), mas a exportação pegou o banco antes de ela chegar
        (self.banco / "poa--a.json").write_text(json.dumps({"nome": "A", "favorito": False, "usado": False, "usadoEm": None, "emU": "2026-11-28T09:00:00.000Z"}))
        j = json.dumps
        (self.t / "aba.json").write_text(j({"values": [
            ["2026-11-28T10:00:00.000Z", "poa--a", "A", j(m()), j(m(usado=True, usadoEm="2026-11-28")), "ab", "2026-11-28T10:00:01.000Z"]]}))
        (self.t / "site.json").write_text(j({"planilha": "P", "aplicadoAte": "2026-11-28T10:00:01.000Z", "aplicados": {"poa--a": {"U": "2026-11-28T10:00:00.000Z"}}}))
        roda(self.t, self.t / "aba.json", "--banco", self.banco, "--site", self.t / "site.json", "--registrar", "--registro", self.reg)
        writes = {w["doc_id"]: json.loads(pathlib.Path(w["file_path"]).read_text()) for w in self.saida("writes.json")}
        self.assertEqual(writes, {"poa--a": {"usado": True, "usadoEm": "2026-11-28", "emU": "2026-11-28T10:00:00.000Z"}}, "aplica: o banco não tem")
        self.assertEqual(self.saida("site.json")["aplicadoAte"], "2026-11-28T10:00:01.000Z", "o documento da carteira não anda para trás")

    def test_linhas_estragadas_a_mao_sao_ignoradas(self):
        (self.banco / "poa--a.json").write_text(json.dumps({"nome": "A", "favorito": True, "usado": False, "usadoEm": None}))
        j = json.dumps
        ok = "2026-11-28T10:00:00.000Z"
        (self.t / "aba.json").write_text(j({"values": [
            [ok, "poa--a", "A", j(m()), "5", "mao", ok],  # quebrava o script (AttributeError)
            [ok, "poa--a", "A", j(m()), "true", "mao", ok],
            [ok, "poa--a", "A", "[]", j(m()), "mao", ok],
            ["lixo", "poa--b", "B", j(m()), j(m(favorito=True)), "mao", ok],  # hora "lixo" vencia tudo
            [ok, "poa--c", "C", j(m()), j(m(favorito=True)), "mao", "lixo"],  # chegada "lixo" virava o corte
            [ok, "poa--c", "C", j(m()), '{"favorito":"true","usado":false,"usadoEm":null}', "mao", ok],
            ["2026-11-28T10:00:01Z", "poa--c", "C", j(m()), j(m(favorito=True)), "mao", ok],
        ]}))
        r = roda(self.t, self.t / "aba.json", "--banco", self.banco, "--registrar", "--registro", self.reg)
        self.assertEqual(self.saida("writes.json"), [], r.stdout)
        self.assertEqual(json.loads(self.reg.read_text())["sincronizadoAte"], "", "nenhuma linha válida: o corte não vira \"lixo\"")

    def test_banco_recuou_depois_da_decisao_da_carteira(self):
        # a carteira decidiu a marca do site das 10:00 (aplicados e registro) e depois o banco recuou: gravação de
        # outra carteira, com hora menor (09:59), marcou o usado de novo. A linha já passou do corte de chegada.
        (self.banco / "poa--a.json").write_text(json.dumps({"nome": "A", "favorito": False, "usado": True, "usadoEm": "2026-11-28", "emU": "2026-11-28T09:59:00.000Z"}))
        j = json.dumps
        (self.t / "aba.json").write_text(j({"values": [
            ["2026-11-28T10:00:00.000Z", "poa--a", "A", j(m(usado=True, usadoEm="2026-11-28")), j(m()), "ab", "2026-11-28T10:00:01.000Z"]]}))
        self.reg.write_text(j({"sincronizadoAte": "2026-11-28T10:00:01.000Z", "marcasEm": {"poa--a": {"U": "2026-11-28T10:00:00.000Z"}}}))
        (self.t / "site.json").write_text(j({"planilha": "P", "aplicadoAte": "2026-11-28T10:00:01.000Z", "aplicados": {"poa--a": {"U": "2026-11-28T10:00:00.000Z"}}}))
        roda(self.t, self.t / "aba.json", "--banco", self.banco, "--site", self.t / "site.json", "--registro", self.reg)
        writes = {w["doc_id"]: json.loads(pathlib.Path(w["file_path"]).read_text()) for w in self.saida("writes.json")}
        self.assertEqual(writes, {"poa--a": {"usado": False, "usadoEm": None, "emU": "2026-11-28T10:00:00.000Z"}})

    def test_empate_de_hora_entre_carteiras(self):
        (self.banco / "poa--a.json").write_text(json.dumps({"nome": "A", "favorito": False, "usado": False, "usadoEm": None, "emU": "2026-11-28T10:00:00.000Z"}))
        j = json.dumps
        em = "2026-11-28T10:00:00.000Z"
        u = m(usado=True, usadoEm="2026-11-28")
        (self.t / "aba.json").write_text(j({"values": [[em, "poa--a", "A", j(m()), j(u), "carteira", em], [em, "poa--a", "A", j(u), j(m()), "carteira", em]]}))
        roda(self.t, self.t / "aba.json", "--banco", self.banco, "--registro", self.reg)
        writes = {w["doc_id"]: json.loads(pathlib.Path(w["file_path"]).read_text()) for w in self.saida("writes.json")}
        self.assertEqual(writes, {"poa--a": {"usado": True, "usadoEm": "2026-11-28", "emU": em}}, "mesmo desempate da página")

    def test_arquivo_do_enviar_marcas_versoes_1_e_2(self):
        v2 = {"tipo": "cupons-em-dobro/marcas-do-site", "versao": 2, "exportadoEm": "2026-11-28T20:00:00.000Z", "copiaDe": "2026-11-28",
              "marcas": [{"em": "2026-11-28T19:00:00.000Z", "id": "poa--a", "nome": "A", "antes": m(), "depois": m(favorito=True)},
                         {"em": "2026-11-28T19:01:00.000Z", "id": "poa--a", "nome": "A", "antes": m(favorito=True), "depois": m()},
                         {"em": "2026-11-28T19:02:00.000Z", "id": "poa--sumiu", "nome": "X", "antes": m(), "depois": m(favorito=True)}]}
        v1 = {"tipo": "cupons-em-dobro/marcas-do-site", "versao": 1, "exportadoEm": "2026-11-28T20:00:00.000Z",
              "marcas": [{"id": "poa--b", "nome": "B", "antes": m(), "depois": m(usado=True, usadoEm="2026-11-28"), "em": "2026-11-28T18:00:00.000Z"}]}
        (self.t / "v2.json").write_text(json.dumps(v2))
        (self.t / "v1.txt").write_text(json.dumps(v1))
        r = roda(self.t, self.t / "v2.json", self.t / "v1.txt", "--banco", self.banco, "--registrar", "--registro", self.reg)
        self.assertIn("não existe na carteira", r.stdout)
        writes = {w["doc_id"]: json.loads(pathlib.Path(w["file_path"]).read_text()) for w in self.saida("writes.json")}
        self.assertEqual(writes, {"poa--b": {"usado": True, "usadoEm": "2026-11-28", "emU": "2026-11-28T18:00:00.000Z"}}, "A favoritou e desfavoritou: nada muda")
        self.assertEqual(json.loads(self.reg.read_text())["sincronizadoAte"], "2026-11-28T20:00:00.000Z")
        # rodar de novo com o registro: nada entra (já chegou)
        roda(self.t, self.t / "v2.json", "--banco", self.banco, "--registro", self.reg)
        self.assertEqual(self.saida("writes.json"), [])

    def aplica(self):
        for w in self.saida("writes.json"):
            f = self.banco / f"{w['doc_id']}.json"
            f.write_text(json.dumps({**json.loads(f.read_text()), **json.loads(pathlib.Path(w["file_path"]).read_text())}))

    def test_arquivos_de_dois_aparelhos_fora_de_ordem(self):
        # vigésima terceira rodada de estresse (01/12/2026): o tablet exportou às 20:10 e o celular às 20:05; o do
        # tablet foi aplicado primeiro. O do celular era cortado pelo sincronizadoAte (20:10) e descartado em silêncio.
        arq = lambda exp, marcas: {"tipo": "cupons-em-dobro/marcas-do-site", "versao": 2, "exportadoEm": exp, "copiaDe": "2026-11-28", "marcas": marcas}
        cel = arq("2026-11-28T20:05:00.000Z", [{"em": "2026-11-28T20:00:00.000Z", "id": "poa--a", "nome": "A", "antes": m(), "depois": m(favorito=True)},
                                               {"em": "2026-11-28T20:01:00.000Z", "id": "poa--c", "nome": "C", "antes": m(), "depois": m(favorito=True)}])
        tab = arq("2026-11-28T20:10:00.000Z", [{"em": "2026-11-28T20:02:00.000Z", "id": "poa--b", "nome": "B", "antes": m(), "depois": m(usado=True, usadoEm="2026-11-28")},
                                               {"em": "2026-11-28T20:03:00.000Z", "id": "poa--c", "nome": "C", "antes": m(), "depois": m(usado=True, usadoEm="2026-11-28")}])
        (self.t / "cel.json").write_text(json.dumps(cel))
        (self.t / "tab.json").write_text(json.dumps(tab))
        roda(self.t, self.t / "tab.json", "--banco", self.banco, "--registrar", "--registro", self.reg)
        self.aplica()
        r = roda(self.t, self.t / "cel.json", "--banco", self.banco, "--registrar", "--registro", self.reg)
        writes = {w["doc_id"]: json.loads(pathlib.Path(w["file_path"]).read_text()) for w in self.saida("writes.json")}
        self.assertEqual(writes, {"poa--a": {"favorito": True, "emF": "2026-11-28T20:00:00.000Z"}, "poa--c": {"favorito": True, "emF": "2026-11-28T20:01:00.000Z"}}, r.stdout)
        self.aplica()
        self.assertEqual(json.loads(self.reg.read_text())["sincronizadoAte"], "2026-11-28T20:10:00.000Z", "o registro não volta")
        # a carteira desfavoritou o a às 20:30; o arquivo do celular reenviado não desfaz isso
        f = self.banco / "poa--a.json"
        f.write_text(json.dumps({**json.loads(f.read_text()), "favorito": False, "emF": "2026-11-28T20:30:00.000Z"}))
        roda(self.t, self.t / "cel.json", "--banco", self.banco, "--registro", self.reg)
        self.assertEqual(self.saida("writes.json"), [])

    def test_recusa_arquivo_errado(self):
        (self.t / "x.json").write_text("{}")
        r = subprocess.run([sys.executable, str(SCRIPT), str(self.t / "x.json"), "--banco", str(self.banco)], capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)


if __name__ == "__main__":
    unittest.main()


class Estragados(unittest.TestCase):
    def test_marca_como_a_pagina_normaliza(self):
        # décima rodada de estresse: tipo errado vale como ausente (favorito 7 não é favorito), como no normaliza() da página
        self.assertEqual(mds.marca({"favorito": 7, "usado": "sim", "usadoEm": "x"}), N)
        self.assertEqual(mds.marca(None), N)
        self.assertEqual(mds.marca({"usado": True, "usadoEm": "2026-13"}), m(usado=True))
        self.assertEqual(mds.marca({"usado": True, "usadoEm": "2026-11-30"}), m(usado=True, usadoEm="2026-11-30"))

    def test_documento_estragado_na_exportacao_nao_derruba(self):
        with tempfile.TemporaryDirectory() as tmp:
            t = pathlib.Path(tmp); banco = t / "cupons"; banco.mkdir()
            (banco / "poa-em-dobro--a.json").write_text("{", encoding="utf-8")
            (banco / "poa-em-dobro--b.json").write_text(json.dumps({"favorito": False, "marcaEm": "x", "emF": 5}), encoding="utf-8")
            linhas = [L("2026-11-30T10:00:00.000Z", "poa-em-dobro--a", {}, {"favorito": True}), L("2026-11-30T10:00:01.000Z", "poa-em-dobro--b", {}, {"favorito": True})]
            (t / "x.json").write_text(json.dumps({"tipo": "cupons-em-dobro/marcas-do-site", "versao": 2, "marcas": linhas}), encoding="utf-8")
            r = subprocess.run([sys.executable, str(SCRIPT), str(t / "x.json"), "--banco", str(banco)], capture_output=True, text=True, cwd=t)
            self.assertNotIn("Traceback", r.stderr)
            self.assertEqual(r.returncode, 0, r.stderr)
