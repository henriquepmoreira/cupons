"""Testes do scripts/sincronizar.py com uma cópia dos dados e um banco simulado.

Rode da raiz do repositório: python3 -m unittest tests/test_sincronizar.py
"""
import json
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

RAIZ = pathlib.Path(__file__).resolve().parent.parent
SCRIPT = RAIZ / "scripts" / "sincronizar.py"


def banco_de(dados):
    """o que o banco teria se estivesse igual aos arquivos (como o gerar-seed grava)"""
    docs = {}
    for f in dados.glob("*.json"):
        if f.name == "geo.json":
            continue
        d = json.loads(f.read_text())
        for c in d["cupons"]:
            doc = {k: v for k, v in c.items() if k != "slug"}
            doc.update(programa=d["programa"], usado=c.get("usado", False), usadoEm=c.get("usadoEm"), pendente=c.get("pendente"))
            docs[f"{d['programa']}--{c['slug']}"] = doc
    return docs


class Sincronizar(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp())
        self.dados = self.tmp / "data"
        shutil.copytree(RAIZ / "data", self.dados)
        self.banco = self.tmp / "banco"
        self.banco.mkdir()
        for id_, doc in banco_de(self.dados).items():
            (self.banco / f"{id_}.json").write_text(json.dumps(doc, ensure_ascii=False))

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def roda(self, *extra):
        r = subprocess.run([sys.executable, str(SCRIPT), str(self.banco), "--dados", str(self.dados), "--saida", str(self.tmp / "saida"), *extra],
                           capture_output=True, text=True, check=True)
        return r.stdout

    def test_igual_nao_gera_nada(self):
        out = self.roda()
        self.assertIn("Marcas diferentes (banco -> arquivo): 0", out)
        self.assertIn("Banco e arquivos iguais", out)
        self.assertEqual(json.loads((self.tmp / "saida" / "writes.json").read_text()), [])

    def test_duas_direcoes(self):
        # a página favoritou e usou um cupom (banco); o arquivo ganhou um nome novo em outro
        f = self.banco / "tour-grande-poa--trigo-pizzaria.json"
        doc = json.loads(f.read_text())
        doc.update(favorito=not doc["favorito"], usado=True, usadoEm="2026-11-18")
        f.write_text(json.dumps(doc, ensure_ascii=False))
        p = self.dados / "poa-em-dobro.json"
        d = json.loads(p.read_text())
        c = next(x for x in d["cupons"] if x["slug"] == "spoleto")
        c["nome"] = "Spoleto Novo Nome"
        p.write_text(json.dumps(d, ensure_ascii=False))

        out = self.roda()
        self.assertIn("Marcas diferentes (banco -> arquivo): 3", out)
        self.assertIn("poa-em-dobro--spoleto: nome", out)
        writes = json.loads((self.tmp / "saida" / "writes.json").read_text())
        self.assertEqual([w["doc_id"] for w in writes], ["poa-em-dobro--spoleto"])
        self.assertEqual(json.loads(pathlib.Path(writes[0]["file_path"]).read_text()), {"nome": "Spoleto Novo Nome"})
        self.assertIsNone(writes[0]["if_version"], "a versão é lida na hora do batch")

        self.roda("--marcas-para-arquivos")
        t = json.loads((self.dados / "tour-grande-poa.json").read_text())
        trigo = next(x for x in t["cupons"] if x["slug"] == "trigo-pizzaria")
        self.assertEqual((trigo["favorito"], trigo["usado"], trigo["usadoEm"]), (doc["favorito"], True, "2026-11-18"))
        self.assertIn('    { "slug": ', (self.dados / "tour-grande-poa.json").read_text(), "formato de um cupom por linha")
        self.assertIn("Marcas diferentes (banco -> arquivo): 0", self.roda())

    def test_campo_que_sai_do_arquivo_sai_do_banco(self):
        # vigésima quarta rodada de estresse (01/12/2026): um campo tirado do arquivo ficava no banco ("não é apagado"),
        # e um dia tirado de horarios ficaria no banco se o update juntar objetos por dentro (dia que falta = não vale)
        arq = self.dados / "tour-grande-poa.json"
        d = json.loads(arq.read_text())
        c = next(x for x in d["cupons"] if x.get("regras") and len(x.get("horarios", {})) >= 2)
        del c["regras"]
        dia = sorted(c["horarios"])[0]
        horarios = {k: v for k, v in c["horarios"].items() if k != dia}
        c["horarios"] = horarios
        arq.write_text(json.dumps(d, ensure_ascii=False))
        out = self.roda()
        self.assertIn("campo 'regras' saiu do arquivo", out)
        id_ = f"tour-grande-poa--{c['slug']}"
        patch = json.loads((self.tmp / "saida" / f"{id_}.json").read_text())
        self.assertEqual(patch["regras"], {"__delete__": True})
        self.assertEqual(patch["horarios"], {**horarios, dia: {"__delete__": True}}, "o objeto inteiro, com o dia que saiu apagado")

        def junta(alvo, p):  # update que junta objetos por dentro (o caso mais exigente)
            for k, v in p.items():
                if isinstance(v, dict) and v.get("__delete__") is True:
                    alvo.pop(k, None)
                elif isinstance(v, dict) and isinstance(alvo.get(k), dict):
                    junta(alvo[k], v)
                else:
                    alvo[k] = v
        f = self.banco / f"{id_}.json"
        doc = json.loads(f.read_text())
        junta(doc, patch)
        f.write_text(json.dumps(doc, ensure_ascii=False))
        self.assertNotIn("regras", doc)
        self.assertEqual(doc["horarios"], horarios)
        self.assertIn("Banco e arquivos iguais", self.roda())

    def test_cupom_novo_e_cupom_so_no_banco(self):
        (self.banco / "poa-em-dobro--fantasma.json").write_text("{}")
        (self.banco / "poa-em-dobro--spoleto.json").unlink()
        out = self.roda()
        self.assertIn("SÓ NO BANCO (confira): poa-em-dobro--fantasma", out)
        self.assertIn("SÓ NO ARQUIVO (cupom novo, use gerar-seed.py): poa-em-dobro--spoleto", out)

    def test_marca_com_tipo_errado_nao_vai_para_o_arquivo(self):
        # décima rodada de estresse: favorito 7 no banco ia parar no data/*.json com --marcas-para-arquivos
        f = self.banco / "tour-grande-poa--trigo-pizzaria.json"
        doc = json.loads(f.read_text())
        doc.update(favorito=7, usadoEm="2026-13-45", usado=True)
        f.write_text(json.dumps(doc, ensure_ascii=False))
        (self.banco / "lixo.json").write_text("{")
        out = self.roda("--marcas-para-arquivos")
        self.assertIn("lixo.json não é um documento de cupom", out)
        self.assertIn("MARCAS COM TIPO ERRADO NO BANCO", out)
        self.assertIn("tour-grande-poa--trigo-pizzaria: favorito banco=7", out)
        self.assertNotIn("Banco e arquivos iguais", out)
        t = json.loads((self.dados / "tour-grande-poa.json").read_text())
        trigo = next(x for x in t["cupons"] if x["slug"] == "trigo-pizzaria")
        self.assertIsInstance(trigo.get("favorito"), bool)
        self.assertNotEqual(trigo.get("usadoEm"), "2026-13-45")


if __name__ == "__main__":
    unittest.main()
