"""Testes do scripts/marcas-do-site.py (marcas do site levadas à carteira).

Rode da raiz do repositório: python3 -m unittest tests/test_marcas_do_site.py
"""
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

RAIZ = pathlib.Path(__file__).resolve().parent.parent
SCRIPT = RAIZ / "scripts" / "marcas-do-site.py"
sys.path.insert(0, str(RAIZ / "scripts"))
import importlib.util  # noqa: E402

_spec = importlib.util.spec_from_file_location("marcas_do_site", SCRIPT)
mds = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mds)

N = {"favorito": False, "usado": False, "usadoEm": None}


def m(**kw):
    return {**N, **kw}


class Decide(unittest.TestCase):
    def test_aplica_quando_a_carteira_nao_mudou(self):
        final, notas = mds.decide(m(), m(), m(favorito=True, usado=True, usadoEm="2026-11-28"))
        self.assertEqual(final, m(favorito=True, usado=True, usadoEm="2026-11-28"))
        self.assertEqual([n[1] for n in notas], ["aplicar", "aplicar"])

    def test_ja_igual(self):
        final, notas = mds.decide(m(favorito=True), m(), m(favorito=True))
        self.assertEqual(final, m(favorito=True))
        self.assertEqual(notas[0][1], "igual")

    def test_favorito_que_o_site_nao_mexeu_fica_o_da_carteira(self):
        final, _ = mds.decide(m(favorito=False, usado=True, usadoEm="2026-11-20"), m(favorito=True), m(favorito=True, usado=True, usadoEm="2026-11-28"))
        self.assertEqual(final["favorito"], False)
        self.assertEqual((final["usado"], final["usadoEm"]), (True, "2026-11-20"), "os dois usados: data mais antiga")

    def test_conflito_usado_vence_com_a_data_mais_antiga(self):
        # o site marcou usado em 28/11; a carteira marcou em 27/11
        final, notas = mds.decide(m(usado=True, usadoEm="2026-11-27"), m(), m(usado=True, usadoEm="2026-11-28"))
        self.assertEqual(uso := (final["usado"], final["usadoEm"]), (True, "2026-11-27"), uso)
        self.assertEqual(notas[0][1], "conflito")
        # o site voltou para disponíveis, mas a carteira marcou como usado com outra data: usado vence
        final, _ = mds.decide(m(usado=True, usadoEm="2026-11-25"), m(usado=True, usadoEm="2026-11-10"), m())
        self.assertEqual((final["usado"], final["usadoEm"]), (True, "2026-11-25"))

    def test_site_desmarca_usado_sem_conflito(self):
        final, notas = mds.decide(m(usado=True, usadoEm="2026-11-10"), m(usado=True, usadoEm="2026-11-10"), m())
        self.assertEqual(final, m())
        self.assertEqual(notas[0][1], "aplicar")

    def test_site_desfavorita(self):
        final, notas = mds.decide(m(favorito=True), m(favorito=True), m(favorito=False))
        self.assertEqual(final["favorito"], False)
        self.assertEqual(notas[0][1], "aplicar")


class Script(unittest.TestCase):
    def test_patches_e_registro(self):
        with tempfile.TemporaryDirectory() as t:
            t = pathlib.Path(t)
            banco = t / "banco" / "cupons"
            banco.mkdir(parents=True)
            (banco / "poa--a.json").write_text(json.dumps({"nome": "A", "favorito": False, "usado": False, "usadoEm": None}))
            (banco / "poa--b.json").write_text(json.dumps({"nome": "B", "favorito": True, "usado": False, "usadoEm": None}))
            arq = {"tipo": "cupons-em-dobro/marcas-do-site", "versao": 1, "exportadoEm": "2026-11-28T20:00:00.000Z", "copiaDe": "2026-11-28",
                   "marcas": [
                       {"id": "poa--a", "nome": "A", "antes": m(), "depois": m(usado=True, usadoEm="2026-11-28"), "em": "2026-11-28T19:00:00.000Z"},
                       {"id": "poa--b", "nome": "B", "antes": m(), "depois": m(favorito=True), "em": "2026-11-28T19:10:00.000Z"},
                       {"id": "poa--sumiu", "nome": "X", "antes": m(), "depois": m(favorito=True), "em": "2026-11-28T19:20:00.000Z"},
                   ]}
            (t / "marcas.txt").write_text(json.dumps(arq))
            reg = t / "site" / "sincronizado.json"
            r = subprocess.run([sys.executable, str(SCRIPT), str(t / "marcas.txt"), "--banco", str(banco), "--registrar", "--registro", str(reg)],
                               capture_output=True, text=True, check=True)
            self.assertIn("não existe na carteira", r.stdout)
            writes = json.loads((t / "banco" / "marcas-do-site" / "writes.json").read_text())
            self.assertEqual([w["doc_id"] for w in writes], ["poa--a"], "B já estava igual")
            self.assertEqual(json.loads(pathlib.Path(writes[0]["file_path"]).read_text()), {"usado": True, "usadoEm": "2026-11-28"})
            self.assertEqual(json.loads(reg.read_text()), {"sincronizadoAte": "2026-11-28T20:00:00.000Z"})

    def test_aba_da_planilha_e_desde(self):
        with tempfile.TemporaryDirectory() as t:
            t = pathlib.Path(t)
            banco = t / "banco" / "cupons"
            banco.mkdir(parents=True)
            (banco / "poa--a.json").write_text(json.dumps({"nome": "A", "favorito": False, "usado": False, "usadoEm": None}))
            (banco / "poa--b.json").write_text(json.dumps({"nome": "B", "favorito": False, "usado": False, "usadoEm": None}))
            j = json.dumps
            linhas = {"range": "marcas!A2:E", "values": [
                # já sincronizada (antes de --desde): não volta a valer, mesmo com a carteira diferente
                ["2026-11-28T09:00:00.000Z", "poa--b", "B", j(m()), j(m(favorito=True))],
                ["2026-11-28T19:00:00.000Z", "poa--a", "A", j(m()), j(m(favorito=True))],
                # a mais recente de cada cupom vale: desfavoritou depois
                ["2026-11-28T19:05:00.000Z", "poa--a", "A", j(m()), j(m(favorito=True, usado=True, usadoEm="2026-11-28"))],
                ["x", "quebrada"],
            ]}
            (t / "aba.json").write_text(j(linhas))
            reg = t / "sinc.json"
            reg.write_text(j({"sincronizadoAte": "2026-11-28T10:00:00.000Z"}))
            r = subprocess.run([sys.executable, str(SCRIPT), str(t / "aba.json"), "--banco", str(banco), "--registrar", "--registro", str(reg)],
                               capture_output=True, text=True, check=True)
            writes = json.loads((t / "banco" / "marcas-do-site" / "writes.json").read_text())
            self.assertEqual([w["doc_id"] for w in writes], ["poa--a"], r.stdout)
            self.assertEqual(json.loads(pathlib.Path(writes[0]["file_path"]).read_text()), {"favorito": True, "usado": True, "usadoEm": "2026-11-28"})
            self.assertEqual(json.loads(reg.read_text())["sincronizadoAte"], "2026-11-28T19:05:00.000Z")

    def test_recusa_arquivo_errado(self):
        with tempfile.TemporaryDirectory() as t:
            f = pathlib.Path(t) / "x.json"
            f.write_text("{}")
            r = subprocess.run([sys.executable, str(SCRIPT), str(f), "--banco", t], capture_output=True, text=True)
            self.assertNotEqual(r.returncode, 0)


if __name__ == "__main__":
    unittest.main()
