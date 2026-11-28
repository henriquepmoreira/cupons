/**
 * Cupons em Dobro: planilha de marcas do site.
 *
 * Ponte entre o site do GitHub Pages e a carteira do claude.ai. O site grava aqui cada favorito e
 * cada "usado" na hora (doPost) e lê as marcas dos outros aparelhos (doGet). A carteira lê a aba
 * "marcas" pelo conector Google Sheets e aplica no banco. Instalação em scripts/site/PLANILHA.md.
 *
 * Aba "marcas", uma linha por marca, só acrescentada (nada é apagado):
 *   em (ISO, hora do aparelho) | id do cupom | nome | antes (JSON) | depois (JSON) | aparelho
 * "antes" e "depois" são { favorito, usado, usadoEm }.
 *
 * Não há login: o endereço do aplicativo da Web funciona como senha. Ele fica só nos aparelhos
 * (Filtros › Lista › Endereço da planilha), nunca no código do site.
 */
const ABA = "marcas";
const COLUNAS = ["em", "id", "nome", "antes", "depois", "aparelho"];

function aba_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let a = ss.getSheetByName(ABA);
  if (!a) {
    a = ss.insertSheet(ABA);
    a.getRange(1, 1, 1, COLUNAS.length).setValues([COLUNAS]);
    a.setFrozenRows(1);
  }
  return a;
}

function resposta_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const DIA = /^\d{4}-\d\d-\d\d$/;
function marca_(m) {
  if (!m || typeof m !== "object" || typeof m.favorito !== "boolean" || typeof m.usado !== "boolean") return null;
  if (m.usadoEm !== null && !(typeof m.usadoEm === "string" && DIA.test(m.usadoEm))) return null;
  return { favorito: m.favorito, usado: m.usado, usadoEm: m.usadoEm };
}
function valida_(m) {
  return m && typeof m.em === "string" && ISO.test(m.em) && typeof m.id === "string" && /^[a-z0-9-]{3,120}$/.test(m.id)
    && marca_(m.antes) && marca_(m.depois);
}

// O site manda { marcas: [{ em, id, nome, antes, depois }], aparelho } em texto simples
function doPost(e) {
  const trava = LockService.getScriptLock();
  trava.waitLock(10000);
  try {
    const d = JSON.parse(e.postData.contents);
    const ms = (Array.isArray(d.marcas) ? d.marcas : []).filter(valida_).slice(0, 200);
    const aparelho = String(d.aparelho || "").replace(/[^\w-]/g, "").slice(0, 20);
    if (ms.length) {
      const a = aba_();
      const r = a.getRange(a.getLastRow() + 1, 1, ms.length, COLUNAS.length);
      r.setNumberFormat("@"); // texto: a planilha não converte a hora em data
      r.setValues(ms.map((m) => [m.em, m.id, String(m.nome || "").slice(0, 120), JSON.stringify(marca_(m.antes)), JSON.stringify(marca_(m.depois)), aparelho]));
    }
    return resposta_({ ok: true, gravadas: ms.length });
  } catch (err) {
    return resposta_({ ok: false, erro: String(err) });
  } finally {
    trava.releaseLock();
  }
}

// ?desde=<ISO>: só as marcas depois dessa hora (a cópia publicada já tem as anteriores)
function doGet(e) {
  const desde = String((e && e.parameter && e.parameter.desde) || "");
  const linhas = aba_().getDataRange().getDisplayValues().slice(1);
  const marcas = [];
  for (const l of linhas) {
    if (!(l[0] > desde)) continue;
    try { marcas.push({ em: l[0], id: l[1], antes: JSON.parse(l[3]), depois: JSON.parse(l[4]) }); } catch (_) {}
  }
  return resposta_({ ok: true, marcas });
}
