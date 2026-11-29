// Roda scripts/site/planilha.gs (o Apps Script da planilha de marcas) em Node, com uma planilha em memória.
// Serve os testes e o teste de estresse: o site fala com ele por HTTP (pg.route), como falaria com o Google,
// inclusive com o redirecionamento que o Apps Script faz (302 para script.googleusercontent.com).
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ARQ = path.join(__dirname, "..", "..", "scripts", "site", "planilha.gs");

function planilha() {
  const abas = new Map();
  const aba = (nome) => {
    const linhas = [];
    let fmtTexto = false;
    const obj = {
      linhas,
      getLastRow: () => linhas.length,
      setFrozenRows: () => {},
      getRange: (r, c, nr = 1, nc = 1) => ({
        setNumberFormat: (f) => { if (f === "@") fmtTexto = true; return this; },
        setValues: (vals) => {
          if (vals.length !== nr || vals.some((l) => l.length !== nc)) throw new Error("tamanho errado em setValues");
          vals.forEach((l, i) => { const lin = (linhas[r - 1 + i] ||= []); l.forEach((v, j) => { lin[c - 1 + j] = v; }); });
        },
        getValue: () => (linhas[r - 1] || [])[c - 1] ?? "",
        setValue: (v) => { (linhas[r - 1] ||= [])[c - 1] = v; },
      }),
      // como a planilha mostra: texto; sem o formato de texto, uma hora ISO viraria data
      getDataRange: () => ({ getDisplayValues: () => linhas.map((l) => Array.from({ length: Math.max(...linhas.map((x) => x.length)) }, (_, j) => (l[j] == null ? "" : String(l[j])))) }),
      get fmtTexto() { return fmtTexto; },
    };
    return obj;
  };
  return {
    abas,
    getSheetByName: (n) => abas.get(n) || null,
    insertSheet: (n) => { const a = aba(n); abas.set(n, a); return a; },
  };
}

function carrega() {
  const ss = planilha();
  let travas = 0;
  const props = new Map();
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null, setProperty: (k, v) => props.set(k, String(v)) }) },
    LockService: { getScriptLock: () => ({ waitLock: () => { if (travas++) throw new Error("trava já presa"); }, releaseLock: () => { travas--; } }) },
    JSON, String, Array, Date, Math, Object,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(ARQ, "utf8"), ctx);
  return {
    ss,
    linhas: () => (ss.getSheetByName("marcas")?.linhas || []),
    post: (corpo) => JSON.parse(ctx.doPost({ postData: { contents: corpo } }).t),
    get: (param) => JSON.parse(ctx.doGet({ parameter: param }).t),
    // o que o conector Google Sheets devolveria para get_values(range "marcas!A2:G")
    valores: () => { const a = ss.getSheetByName("marcas"); return a ? a.getDataRange().getDisplayValues().slice(1).map((l) => l.slice(0, 7)) : []; },
  };
}

const URL = "https://script.google.com/macros/s/TESTE_123/exec";
const cors = { "access-control-allow-origin": "*" };

/**
 * Liga uma página a um Apps Script emulado. Opções: o.offline() → true derruba a chamada antes de chegar;
 * o.perde() → true deixa o Apps Script gravar e derruba a resposta (o aparelho não fica sabendo);
 * o.atraso() → ms de espera. O Google responde por um 302 para script.googleusercontent.com; aqui a
 * resposta vem direto, porque o Chromium não deixa a rota interceptar o salto do redirecionamento.
 */
async function ligar(pg, as, o = {}) {
  await pg.route(`${URL}**`, async (r) => {
    if (o.offline?.()) return r.abort("internetdisconnected");
    const ms = o.atraso?.() || 0;
    if (ms) await new Promise((ok) => setTimeout(ok, ms));
    const res = r.request().method() === "POST" ? as.post(r.request().postData() || "")
      : as.get(Object.fromEntries(new globalThis.URL(r.request().url()).searchParams));
    if (o.perde?.()) return r.abort("connectionreset");
    return r.fulfill({ contentType: "application/json", headers: cors, body: JSON.stringify(res) });
  });
}

module.exports = { carrega, ligar, URL };
