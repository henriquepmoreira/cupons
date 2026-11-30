// Planilha de marcas do site: o site grava cada toque na hora e lê os dos outros aparelhos; a carteira lê a aba
// pelo conector Google Sheets e aplica no banco. O Apps Script é o de verdade (scripts/site/planilha.gs), rodando
// em Node (lib/appsscript.js). Cada teste "estresse:" é um defeito que o teste de estresse de 29/11/2026 achou.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { abrir, fechar, cupons, abrirFiltros, fecharFiltros, espera, texto } = require("./lib/pagina");
const { carrega, ligar, URL, URL_LEITURA } = require("./lib/appsscript");

after(fechar);

const N = { favorito: false, usado: false, usadoEm: null };
const snapshot = (extra = {}) => ({ geradoEm: "2026-11-28", ...extra, cupons: cupons() });
const estado = (pg) => pg.evaluate(() => JSON.parse(localStorage.getItem("cupons-em-dobro:site-marcas:v1")));
const livres = () => cupons().filter((c) => !c.favorito && !c.usado);
const comPlanilha = (extra = {}) => `if (!sessionStorage.getItem("__ok")) { localStorage.setItem("cupons-em-dobro:site-marcas:v1", ${JSON.stringify(JSON.stringify({ ligado: true, url: URL, ...extra }))}); sessionStorage.setItem("__ok", "1"); }`;
const sincroniza = (pg) => pg.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
async function cartao(pg, c) { await pg.fill("#q", c.nome); await espera(pg, 250); return pg.locator(`#grid .ticket[data-id="${c.id}"]`); }
// outro aparelho grava direto no Apps Script
const deOutro = (as, ...linhas) => as.post(JSON.stringify({ aparelho: "outro", marcas: linhas.map(([em, c, antes, depois]) => ({ em, id: c.id, nome: c.nome, antes: { ...N, ...antes }, depois: { ...N, ...depois } })) }));

test("site: com o endereço da planilha, cada toque vai na hora, com o antes e o depois daquele toque", async () => {
  const as = carrega();
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00", antes: (p) => ligar(p, as) });
  const [a, b] = livres();
  // marca feita antes de ligar a planilha também vai
  await abrirFiltros(pg); await pg.click("#site-marcar"); await fecharFiltros(pg);
  await (await cartao(pg, a)).locator(".heart").click();
  await espera(pg, 50);
  await abrirFiltros(pg);
  assert.equal(await pg.$eval("#site-planilha", (e) => e.hidden), false);
  await pg.fill("#site-url", URL);
  await pg.click("#site-url-ok");
  await espera(pg, 300);
  assert.match(await texto(pg, "#toast-msg"), /Planilha ligada/);
  await fecharFiltros(pg);
  const cb = await cartao(pg, b);
  await cb.locator(".heart").click(); await espera(pg, 50);
  await cb.locator(".heart").click(); await espera(pg, 300); // favoritou e desfavoritou
  const linhas = as.valores().map(([em, id, , antes, depois, aparelho, recebido]) => ({ em, id, antes: JSON.parse(antes), depois: JSON.parse(depois), aparelho, recebido }));
  assert.deepEqual(linhas.map((l) => [l.id, l.antes.favorito, l.depois.favorito]), [[a.id, false, true], [b.id, false, true], [b.id, true, false]]);
  assert.ok(linhas.every((l) => /^[a-z0-9]{3,}$/.test(l.aparelho) && l.recebido >= "2026"), "aparelho e hora de chegada");
  assert.ok(linhas[1].em < linhas[2].em, "horas crescentes no aparelho");
  assert.equal(await pg.$eval("#site-envio", (e) => e.hidden), true, "nada na fila");
  assert.match(await texto(pg, "#notice"), /vão para a planilha na hora/);
  assert.deepEqual((await estado(pg)).fila, []);
  assert.deepEqual(pg.erros, []);
});

test("estresse: por campo, o último que mudou vence (a linha de outro aparelho não apaga o favorito daqui)", async () => {
  const as = carrega();
  const c = livres()[0];
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00", prefs: { status: "todos" }, init: comPlanilha(), antes: (p) => ligar(p, as) });
  await (await cartao(pg, c)).locator(".heart").click(); // favorito aqui, às 12:00
  await espera(pg, 200);
  // outro aparelho, sem ter visto o favorito, marca como usado às 12:05
  deOutro(as, ["2026-11-28T15:05:00.000Z", c, {}, { usado: true, usadoEm: "2026-11-28" }]);
  await sincroniza(pg); await espera(pg, 300);
  const card = await cartao(pg, c);
  assert.equal(await card.locator(".heart").getAttribute("aria-pressed"), "true", "o favorito continua");
  assert.equal(await card.evaluate((t) => t.classList.contains("is-used")), true, "e o usado chegou");
  assert.deepEqual(pg.erros, []);
});

test("estresse: com o relógio do celular atrasado, o toque feito depois de ver a marca de outro aparelho vence", async () => {
  const as = carrega();
  const c = livres()[0];
  // relógio 10 minutos atrasado neste aparelho
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), init: `const __n = Date.now.bind(Date); Date.now = () => __n() - 600000; ${comPlanilha()}`, antes: (p) => ligar(p, as) });
  deOutro(as, [new Date().toISOString(), c, {}, { favorito: true }]); // o outro aparelho, com a hora certa
  await sincroniza(pg); await espera(pg, 300);
  const card = await cartao(pg, c);
  assert.equal(await card.locator(".heart").getAttribute("aria-pressed"), "true");
  await card.locator(".heart").click(); // desfavorita aqui, depois de ver
  await espera(pg, 300);
  const [, , , , depois, , ] = as.valores().at(-1);
  const linhas = as.valores();
  assert.equal(JSON.parse(depois).favorito, false);
  assert.ok(linhas.at(-1)[0] > linhas[0][0], `a hora do toque (${linhas.at(-1)[0]}) vem depois da marca vista (${linhas[0][0]})`);
  assert.deepEqual(pg.erros, []);
});

test("estresse: marca antiga de um aparelho que ficou sem rede chega depois da cópia e vale", async () => {
  const as = carrega();
  const c = livres()[0];
  // marcada às 08:00, mas só chegou à planilha agora (depois do sincronizadoAte da cópia)
  deOutro(as, ["2026-11-28T08:00:00.000Z", c, {}, { favorito: true }]);
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot({ sincronizadoAte: "2026-11-28T10:00:00.000Z" }), data: "2026-11-28T12:00:00",
    init: comPlanilha(), antes: (p) => ligar(p, as) });
  await espera(pg, 300);
  assert.equal(await (await cartao(pg, c)).locator(".heart").getAttribute("aria-pressed"), "true");
  assert.deepEqual(pg.erros, []);
});

test("estresse: sem rede, a marca fica na fila; resposta perdida depois de gravar repete a linha sem mudar nada", async () => {
  const as = carrega();
  let off = true, perde = false;
  const c = livres()[0];
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00", init: comPlanilha(),
    antes: (p) => ligar(p, as, { offline: () => off, perde: () => perde }) });
  await (await cartao(pg, c)).locator(".heart").click();
  await espera(pg, 300);
  assert.match(await texto(pg, "#site-envio"), /^1 marca deste aparelho ainda não chegou à planilha: a planilha não respondeu agora/);
  assert.equal((await estado(pg)).fila.length, 1);
  // a rede volta, mas a resposta se perde: o Apps Script gravou e o aparelho manda de novo
  off = false; perde = true;
  await pg.evaluate(() => dispatchEvent(new Event("online"))); await espera(pg, 300);
  assert.equal(as.valores().length, 1);
  assert.equal((await estado(pg)).fila.length, 1, "o aparelho não ficou sabendo");
  perde = false;
  await sincroniza(pg); await espera(pg, 400);
  assert.equal(as.valores().length, 2, "linha repetida");
  assert.deepEqual((await estado(pg)).fila, []);
  assert.equal(await (await cartao(pg, c)).locator(".heart").getAttribute("aria-pressed"), "true", "a repetida não muda nada");
  assert.equal(await pg.$eval("#site-envio", (e) => e.hidden), true);
});

test("site: endereço que não é de aplicativo da Web do Apps Script é recusado", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot() });
  await abrirFiltros(pg);
  await pg.click("#site-marcar");
  await pg.fill("#site-url", "https://exemplo.com/planilha");
  await pg.click("#site-url-ok");
  await espera(pg, 100);
  assert.match(await texto(pg, "#toast-msg"), /Endereço inválido/);
  assert.equal((await estado(pg)).url, "");
});

test("carteira: aplica por campo, decide os conflitos e guarda até onde leu e a hora de cada campo", async () => {
  const [a, b, c, d, e] = livres();
  const as = carrega();
  deOutro(as,
    ["2026-11-27T10:00:00.000Z", d, {}, { favorito: true }], // chegou antes de aplicadoAte: já lida (o banco já tem)
  );
  const T0 = as.valores()[0][6];
  deOutro(as,
    ["2026-11-28T10:00:00.000Z", a, {}, { favorito: true }],
    ["2026-11-28T10:01:00.000Z", a, {}, { usado: true, usadoEm: "2026-11-28" }], // outro aparelho, sem ter visto o favorito
    ["2026-11-28T10:02:00.000Z", b, {}, { favorito: true }],
    ["2026-11-28T10:03:00.000Z", b, { favorito: true }, {}], // favoritou e desfavoritou
    // a carteira já marcou c como usado em 26/11; o site, em 28/11, a partir de disponível: conflito, data mais antiga
    ["2026-11-28T10:04:00.000Z", c, {}, { usado: true, usadoEm: "2026-11-28" }],
    // e chegou tarde, mais velha que a hora que já vale no favorito de e: perde
    ["2026-11-28T09:00:00.000Z", e, {}, { favorito: true }],
  );
  const pg = await abrir({
    data: "2026-11-28T12:00:00",
    ajustar: (docs) => { const x = docs.find((y) => y.id === c.id); x.usado = true; x.usadoEm = "2026-11-26"; docs.find((y) => y.id === d.id).favorito = true; },
    init: `window.__userDocs = { site: { planilha: "PLANILHA_ID", aplicadoAte: ${JSON.stringify(T0)}, aplicados: { ${JSON.stringify(e.id)}: { F: "2026-11-28T09:30:00.000Z" } } } };
      window.__chamadas = [];
      window.__mcp = { callTool: async (server, tool, input) => { window.__chamadas.push({ server, tool, input }); return { payload: { range: input.range, values: await window.__valores() } }; } };`,
    antes: (p) => p.exposeFunction("__valores", () => as.valores()),
  });
  await espera(pg, 600);
  const chamadas = await pg.evaluate(() => window.__chamadas);
  assert.deepEqual(chamadas[0], { server: "Google Sheets", tool: "get_values", input: { spreadsheetId: "PLANILHA_ID", range: "marcas!A2:G" } });
  const por = {};
  for (const x of await pg.evaluate(() => window.__escritas)) por[x.id] = { ...por[x.id], ...x.patch };
  assert.deepEqual(por[a.id], { favorito: true, usado: true, usadoEm: "2026-11-28", emF: "2026-11-28T10:00:00.000Z", emU: "2026-11-28T10:01:00.000Z" }, "os dois campos de a, com a hora de cada um");
  assert.equal(por[b.id], undefined, "b: favoritou e desfavoritou");
  assert.equal(por[c.id], undefined, "c continua usado em 26/11");
  assert.equal(por[d.id], undefined, "d: linha já lida");
  assert.equal(por[e.id], undefined, "e: marca velha");
  const cfg = await pg.evaluate(() => window.__userDocs.site);
  assert.equal(cfg.aplicadoAte, as.valores().at(-1)[6]);
  assert.deepEqual(cfg.aplicados[a.id], { F: "2026-11-28T10:00:00.000Z", U: "2026-11-28T10:01:00.000Z" });
  assert.deepEqual(cfg.aplicados[b.id], { F: "2026-11-28T10:03:00.000Z" });
  assert.deepEqual(cfg.aplicados[e.id], { F: "2026-11-28T09:30:00.000Z" });
  assert.match(await texto(pg, "#toast-msg"), /^1 cupom marcado no site foi atualizado na carteira\.$/);
  // ler de novo não aplica nada outra vez
  const n = (await pg.evaluate(() => window.__escritas)).length;
  await sincroniza(pg); await espera(pg, 400);
  assert.equal((await pg.evaluate(() => window.__escritas)).length, n);
  assert.deepEqual(pg.erros, []);
});

test("carteira: sem planilha configurada ou sem conector, nada é lido nem gravado", async () => {
  const pg = await abrir({ init: `window.__chamadas = []; window.__mcp = { callTool: async () => { window.__chamadas.push(1); return { payload: { values: [] } }; } };` });
  await espera(pg, 400);
  assert.deepEqual(await pg.evaluate(() => window.__chamadas), []);
  await pg.context().close();
  const pg2 = await abrir({ init: `window.__userDocs = { site: { planilha: "X" } };` }); // sem mcp
  await espera(pg2, 400);
  assert.deepEqual(pg2.erros, []);
  assert.equal(await pg2.evaluate(() => (window.__escritasUser || []).length), 0);
});

test("Apps Script: recusa linhas inválidas, grava em texto e devolve só o que chegou depois de ?desde", async () => {
  const as = carrega();
  const r = as.post(JSON.stringify({ aparelho: "ab<script>", marcas: [
    { em: "2026-11-28T10:00:00.000Z", id: "poa-em-dobro--x", nome: "X", antes: N, depois: { ...N, favorito: true } },
    { em: "ontem", id: "poa-em-dobro--y", antes: N, depois: N },
    { em: "2026-11-28T10:00:00.000Z", id: "ID ERRADO", antes: N, depois: N },
    { em: "2026-11-28T10:00:00.000Z", id: "poa-em-dobro--z", antes: N, depois: { ...N, usado: true, usadoEm: "amanhã" } },
  ] }));
  assert.deepEqual(r, { ok: true, gravadas: 1 });
  assert.equal(as.ss.getSheetByName("marcas").fmtTexto, true, "colunas em texto");
  assert.equal(as.valores()[0][5], "abscript", "aparelho limpo");
  assert.deepEqual(as.post("não é json").ok, false);
  const rec = as.valores()[0][6];
  assert.equal(as.get({ desde: "" }).marcas.length, 1);
  assert.equal(as.get({ desde: rec }).marcas.length, 0);
  // planilha da versão 74 (sem a coluna "recebido"): o cabeçalho ganha a coluna e as linhas antigas valem pela hora da marca
  const velha = carrega();
  const aba = velha.ss.insertSheet("marcas");
  aba.getRange(1, 1, 1, 6).setValues([["em", "id", "nome", "antes", "depois", "aparelho"]]);
  aba.getRange(2, 1, 1, 6).setValues([["2026-11-28T09:00:00.000Z", "poa-em-dobro--x", "X", JSON.stringify(N), JSON.stringify({ ...N, favorito: true }), "ab"]]);
  assert.equal(velha.get({ desde: "2026-11-28T08:00:00.000Z" }).marcas[0].recebido, "2026-11-28T09:00:00.000Z");
  assert.equal(aba.linhas[0][6], "recebido");
});

test("estresse: a carteira e o marcas-do-site.py tomam as mesmas decisões (300 linhas aleatórias, 3 sementes)", async () => {
  const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
  const alvo = livres().slice(0, 6);
  for (const semente of [7, 8, 9]) {
    let x = semente; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    const marca = () => { const u = rnd() < 0.5; return { favorito: rnd() < 0.5, usado: u, usadoEm: u ? (rnd() < 0.5 ? "2026-11-27" : "2026-11-28") : null }; };
    // estado da carteira antes: alguns já mudados nela (para cair nos conflitos)
    const inicio = Object.fromEntries(alvo.map((c) => [c.id, rnd() < 0.5 ? marca() : { ...N }]));
    const valores = [];
    for (let i = 0; i < 300; i++) {
      const c = alvo[Math.floor(rnd() * alvo.length)];
      const em = new Date(Date.UTC(2026, 10, 28, 10, 0, Math.floor(rnd() * 3600))).toISOString();
      valores.push([em, c.id, c.nome, JSON.stringify(marca()), JSON.stringify(marca()), "ab", new Date(Date.UTC(2026, 10, 28, 12, 0, i)).toISOString()]);
    }
    const aplicadoAte = valores[49][6]; // as 50 primeiras já foram lidas
    const aplicados = { [alvo[0].id]: { F: "2026-11-28T10:30:00.000Z" } };
    const pg = await abrir({
      ajustar: (docs) => { for (const d of docs) if (inicio[d.id]) Object.assign(d, inicio[d.id]); },
      init: `window.__userDocs = { site: { planilha: "P", aplicadoAte: ${JSON.stringify(aplicadoAte)}, aplicados: ${JSON.stringify(aplicados)} } };
        window.__mcp = { callTool: async () => ({ payload: { values: ${JSON.stringify(valores)} } }) };`,
    });
    await espera(pg, 600);
    const js = await pg.evaluate((ids) => Object.fromEntries(ids.map((id) => { const d = window.__docs.find((y) => y.id === id); return [id, { favorito: !!d.favorito, usado: !!d.usado, usadoEm: d.usado ? d.usadoEm || null : null }]; })), alvo.map((c) => c.id));
    const cfgJs = await pg.evaluate(() => window.__userDocs.site);
    await pg.context().close();
    // o mesmo pelo script
    const t = fs.mkdtempSync(path.join(os.tmpdir(), "paridade-"));
    fs.mkdirSync(path.join(t, "banco", "cupons"), { recursive: true });
    for (const c of alvo) fs.writeFileSync(path.join(t, "banco", "cupons", `${c.id}.json`), JSON.stringify({ nome: c.nome, ...inicio[c.id] }));
    fs.writeFileSync(path.join(t, "aba.json"), JSON.stringify({ values: valores }));
    fs.writeFileSync(path.join(t, "site.json"), JSON.stringify({ planilha: "P", aplicadoAte, aplicados }));
    // o mesmo ponto de partida da carteira, como registro do script (ele não confia no aplicados da carteira)
    fs.writeFileSync(path.join(t, "reg.json"), JSON.stringify({ sincronizadoAte: aplicadoAte, marcasEm: aplicados }));
    execFileSync("python3", [path.join(__dirname, "..", "scripts", "marcas-do-site.py"), path.join(t, "aba.json"), "--banco", path.join(t, "banco", "cupons"), "--site", path.join(t, "site.json"), "--registro", path.join(t, "reg.json")], { stdio: "pipe" });
    const py = Object.fromEntries(alvo.map((c) => [c.id, { ...inicio[c.id] }]));
    for (const w of JSON.parse(fs.readFileSync(path.join(t, "banco", "marcas-do-site", "writes.json"), "utf8"))) Object.assign(py[w.doc_id], JSON.parse(fs.readFileSync(w.file_path, "utf8")));
    for (const id in py) { delete py[id].emF; delete py[id].emU; } // compara as marcas (a hora de cada campo é conferida em aplicados)
    for (const id in py) if (!py[id].usado) py[id].usadoEm = null;
    assert.deepEqual(js, py, `semente ${semente}`);
    const sitePy = JSON.parse(fs.readFileSync(path.join(t, "banco", "marcas-do-site", "site.json"), "utf8"));
    assert.equal(cfgJs.aplicadoAte, sitePy.aplicadoAte);
    assert.deepEqual(cfgJs.aplicados, sitePy.aplicados);
    fs.rmSync(t, { recursive: true });
  }
});

// carteira ligada ao Apps Script emulado pelo conector: get_values lê, append_values acrescenta
// o get_values de verdade devolve só o intervalo pedido ("marcas!A2:G", "marcas!A40:G", "marcas!G40:G")
function recorta(v, range) {
  const m = /!([A-G])(\d+)(?::([A-G])\d*)?$/.exec(range || "");
  if (!m) return v;
  const c0 = m[1].charCodeAt(0) - 65, c1 = (m[3] || m[1]).charCodeAt(0) - 65;
  return v.slice(Number(m[2]) - 2).map((l) => l.slice(c0, c1 + 1));
}
const carteiraCom = (as, cfg, extra = "") => ({
  init: `window.__userDocs = { site: ${JSON.stringify(cfg)} }; window.__chamadas = [];
    window.__mcp = { callTool: async (server, tool, input) => {
      window.__chamadas.push({ tool, input });
      if (window.__falhaAnexo && tool === "append_values") throw Object.assign(new Error("falha"), { code: "server_unavailable", retryable: true });
      if (tool === "append_values") { await window.__anexa(input.values); return { payload: { updates: { updatedRows: input.values.length } } }; }
      return { payload: { range: input.range, values: await window.__valores(input.range) } };
    } }; ${extra}`,
  antes: async (p) => { await p.exposeFunction("__valores", (range) => recorta(as.valores(), range)); await p.exposeFunction("__anexa", (v) => as.anexa(v)); },
});

test("carteira: a marca feita nela vai para a planilha (o site a vê) e a leitura seguinte pula a própria linha", async () => {
  const as = carrega();
  const c = livres()[0];
  deOutro(as, ["2026-11-28T09:00:00.000Z", livres()[1], {}, { favorito: true }]);
  const rec0 = as.valores()[0][6];
  const pg = await abrir({ ...carteiraCom(as, { planilha: "P", aplicadoAte: rec0, aplicados: {} }) });
  await espera(pg, 500);
  await (await cartao(pg, c)).locator(".heart").click();
  await espera(pg, 1500); // a anotação espera 0,8 s para juntar toques seguidos
  const anexos = (await pg.evaluate(() => window.__chamadas)).filter((x) => x.tool === "append_values");
  assert.equal(anexos.length, 1);
  assert.equal(anexos[0].input.spreadsheetId, "P");
  assert.equal(anexos[0].input.range, "marcas!A1");
  const [em, id, nome, antes, depois, aparelho, recebido] = anexos[0].input.values[0];
  assert.deepEqual([id, nome, aparelho], [c.id, c.nome, "carteira"]);
  assert.deepEqual([JSON.parse(antes).favorito, JSON.parse(depois).favorito], [false, true]);
  assert.ok(recebido > rec0, "chega depois do que já está na planilha");
  const cfg = await pg.evaluate(() => window.__userDocs.site);
  assert.deepEqual(cfg.aplicados[c.id], { F: em }, "a hora da marca vale no campo");
  // o site lê a linha da carteira
  const site = await abrir({ site: true, semBanco: true, snapshot: snapshot({ sincronizadoAte: rec0 }), init: comPlanilha(), antes: (p) => ligar(p, as) });
  await espera(site, 300);
  assert.equal(await (await cartao(site, c)).locator(".heart").getAttribute("aria-pressed"), "true");
  await site.context().close();
  // ler de novo: a própria linha não vira gravação
  const n = (await pg.evaluate(() => window.__escritas)).length;
  await sincroniza(pg); await espera(pg, 500);
  assert.equal((await pg.evaluate(() => window.__escritas)).length, n);
  assert.deepEqual(pg.erros, []);
});

test("carteira: gravação recusada pelo banco não vai para a planilha; falha do conector fica na fila e vai depois", async () => {
  const as = carrega();
  const [a, b] = livres();
  const pg = await abrir({ ...carteiraCom(as, { planilha: "P", aplicadoAte: "" }) });
  await espera(pg, 500);
  await pg.evaluate(() => { window.__falhaEscrita = "outro"; });
  await (await cartao(pg, a)).locator(".heart").click();
  await espera(pg, 1500);
  assert.equal(as.valores().length, 0, "o banco recusou: nada na planilha");
  await pg.evaluate(() => { window.__falhaEscrita = null; window.__falhaAnexo = true; });
  await (await cartao(pg, b)).locator(".heart").click();
  await espera(pg, 1500);
  assert.equal(as.valores().length, 0);
  await pg.evaluate(() => { window.__falhaAnexo = false; });
  await sincroniza(pg); await espera(pg, 800);
  assert.deepEqual(as.valores().map((l) => l[1]), [b.id], "foi na nova tentativa");
  assert.deepEqual(pg.erros, []);
});

test("site: sem o endereço de escrita, lê as marcas novas pelo endereço público da cópia (só leitura)", async () => {
  const as = carrega();
  const c = livres()[0];
  deOutro(as, ["2026-11-28T11:00:00.000Z", c, {}, { favorito: true }]);
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot({ leitura: URL_LEITURA }), antes: (p) => ligar(p, as) });
  await espera(pg, 300);
  assert.equal(await (await cartao(pg, c)).locator(".heart").getAttribute("aria-pressed"), "true");
  assert.equal(await pg.$eval("#grid .ticket .heart", (b) => b.disabled), true, "continua só para consulta");
  assert.deepEqual(pg.erros, []);
  await pg.context().close();
  // leitura fora do ar: fica a cópia, sem aviso
  const pg2 = await abrir({ site: true, semBanco: true, snapshot: snapshot({ leitura: URL_LEITURA }), antes: (p) => ligar(p, as, { offline: () => true }) });
  await espera(pg2, 300);
  assert.equal(await pg2.$eval("#site-envio", (e) => e.hidden), true);
  assert.equal(await (await cartao(pg2, c)).locator(".heart").getAttribute("aria-pressed"), "false");
  await pg2.context().close();
  // endereço que não é do Apps Script é ignorado
  const pg3 = await abrir({ site: true, semBanco: true, snapshot: snapshot({ leitura: "https://exemplo.com/x" }) });
  await espera(pg3, 300);
  assert.deepEqual(pg3.erros, []);
});

test("Apps Script de leitura: sem doPost e com a mesma resposta do doGet do planilha.gs", () => {
  const as = carrega();
  assert.deepEqual(as.temPost, { escrita: true, leitura: false });
  deOutro(as, ["2026-11-28T11:00:00.000Z", livres()[0], {}, { favorito: true }]);
  as.anexa([["2026-11-28T11:01:00.000Z", livres()[1].id, "Y", JSON.stringify(N), JSON.stringify({ ...N, usado: true, usadoEm: "2026-11-28" }), "carteira", "2099-01-01T00:00:00.000Z"]]);
  assert.deepEqual(as.leitura({ desde: "" }), as.get({ desde: "" }));
  assert.equal(as.leitura({ desde: as.valores()[0][6] }).marcas.length, 1);
});

test("estresse: a fila da carteira para a planilha sobrevive a recarregar com o conector fora do ar", async () => {
  const as = carrega();
  const c = livres()[0];
  const opc = carteiraCom(as, { planilha: "P", aplicadoAte: "" }, "window.__falhaAnexo = !sessionStorage.getItem('__depois');");
  const pg = await abrir(opc);
  await espera(pg, 500);
  await (await cartao(pg, c)).locator(".heart").click();
  await espera(pg, 1500);
  assert.equal(as.valores().length, 0, "o conector falhou");
  await pg.evaluate(() => sessionStorage.setItem("__depois", "1"));
  await pg.reload(); await pg.waitForSelector(".ticket"); await espera(pg, 1500);
  assert.deepEqual(as.valores().map((l) => [l[1], l[5]]), [[c.id, "carteira"]], "foi depois de recarregar");
  assert.deepEqual(pg.erros, []);
});

test("estresse: duas carteiras abertas: a hora da marca vai no cupom (marcaEm) e a outra, com o relógio atrasado, carimba depois dela", async () => {
  const as = carrega();
  const c = livres()[0];
  const futuro = new Date(Date.now() + 3 * 60000).toISOString(); // marca feita na outra carteira, relógio 3 min adiantado
  const pg = await abrir({
    ...carteiraCom(as, { planilha: "P", aplicadoAte: "" }, "const __n = Date.now.bind(Date); Date.now = () => __n() - 7 * 60000;"), // e esta, 7 min atrasada
    ajustar: (docs) => { const d = docs.find((y) => y.id === c.id); d.favorito = true; d.marcaEm = { F: futuro }; },
  });
  await espera(pg, 500);
  await (await cartao(pg, c)).locator(".heart").click(); // desfavorita depois de ver
  await espera(pg, 1500);
  const [em, , , antes, depois] = as.valores()[0];
  assert.equal(JSON.parse(antes).favorito, true);
  assert.equal(JSON.parse(depois).favorito, false);
  assert.ok(em > futuro, `${em} vem depois de ${futuro}`);
  const esc = (await pg.evaluate(() => window.__escritas)).find((x) => x.id === c.id);
  assert.deepEqual(esc.patch, { favorito: false, emF: em }, "a hora vai junto no cupom, num campo só do favorito");
  assert.deepEqual(pg.erros, []);
});

test("estresse: marca do site mais velha que a hora gravada no cupom não passa por cima (carteira e site)", async () => {
  const as = carrega();
  const c = livres()[0];
  deOutro(as, ["2026-11-28T10:00:00.000Z", c, {}, { favorito: true }]); // chegou agora, mas é das 10:00
  const ajustar = (docs) => { const d = docs.find((y) => y.id === c.id); d.marcaEm = { F: "2026-11-28T11:00:00.000Z" }; }; // a carteira mexeu às 11:00
  const pg = await abrir({ ...carteiraCom(as, { planilha: "P", aplicadoAte: "" }), ajustar });
  await espera(pg, 600);
  assert.equal((await pg.evaluate(() => window.__escritas)).length, 0);
  await pg.context().close();
  const cop = snapshot(); cop.cupons.find((y) => y.id === c.id).marcaEm = { F: "2026-11-28T11:00:00.000Z" };
  const site = await abrir({ site: true, semBanco: true, snapshot: { ...cop, leitura: URL_LEITURA }, antes: (p) => ligar(p, as) });
  await espera(site, 300);
  assert.equal(await (await cartao(site, c)).locator(".heart").getAttribute("aria-pressed"), "false");
  assert.deepEqual(site.erros, []);
});

test("estresse: o site lê só o que chegou depois da última leitura (com folga de 15 min), não tudo desde a cópia", async () => {
  const as = carrega();
  const [a, b] = livres();
  deOutro(as, ["2026-11-28T09:00:00.000Z", a, {}, { favorito: true }]);
  const pedidos = [];
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot({ sincronizadoAte: "2026-11-01T00:00:00.000Z" }), init: comPlanilha(),
    antes: async (p) => { await ligar(p, as); p.on("request", (r) => { if (r.url().startsWith(URL)) pedidos.push(new globalThis.URL(r.url()).searchParams.get("desde")); }); } });
  await espera(pg, 300);
  const rec = as.valores()[0][6];
  deOutro(as, ["2026-11-28T09:05:00.000Z", b, {}, { favorito: true }]);
  await sincroniza(pg); await espera(pg, 300);
  assert.equal(pedidos[0], "2026-11-01T00:00:00.000Z", "a primeira leitura parte da cópia");
  assert.equal(pedidos.at(-1), new Date(Date.parse(rec) - 15 * 60000).toISOString(), "a seguinte, da última linha lida menos 15 min");
  assert.equal(await (await cartao(pg, b)).locator(".heart").getAttribute("aria-pressed"), "true");
  assert.equal(await (await cartao(pg, a)).locator(".heart").getAttribute("aria-pressed"), "true");
  assert.deepEqual(pg.erros, []);
});

test("estresse: sem espaço no navegador, marcar continua funcionando e a marca vai à planilha", async () => {
  const as = carrega();
  const c = livres()[0];
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), init: `${comPlanilha()}
    const __set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (sessionStorage.getItem("__ok") && String(k).startsWith("cupons-em-dobro:")) throw new DOMException("cheio", "QuotaExceededError"); return __set.call(this, k, v); };`,
    antes: (p) => ligar(p, as) });
  await espera(pg, 300);
  await (await cartao(pg, c)).locator(".heart").click();
  await espera(pg, 400);
  assert.equal(await (await cartao(pg, c)).locator(".heart").getAttribute("aria-pressed"), "true");
  assert.deepEqual(as.valores().map((l) => l[1]), [c.id]);
  assert.deepEqual(pg.erros, []);
});

test("estresse: duas carteiras gravando o mesmo campo ao mesmo tempo terminam na marca de maior hora", async () => {
  const as = carrega();
  const [a, b] = livres();
  const pg = await abrir({ ...carteiraCom(as, { planilha: "P", aplicadoAte: "" }) });
  await espera(pg, 500);
  await (await cartao(pg, a)).locator(".heart").click(); // esta favorita a
  await (await cartao(pg, b)).locator(".heart").click(); // e b
  await espera(pg, 300);
  const minhas = await pg.evaluate(() => window.__escritas.map((e) => [e.id, e.patch.emF]));
  const emA = minhas.find((x) => x[0] === a.id)[1], emB = minhas.find((x) => x[0] === b.id)[1];
  // a outra carteira, sem ter visto, gravou por cima: em a com hora menor, em b com hora maior
  await pg.evaluate(([a, b, emA, emB]) => {
    const menos = new Date(Date.parse(emA) - 60000).toISOString(), mais = new Date(Date.parse(emB) + 60000).toISOString();
    Object.assign(window.__docs.find((d) => d.id === a), { favorito: false, emF: menos });
    Object.assign(window.__docs.find((d) => d.id === b), { favorito: false, emF: mais });
    window.__escritas.length = 0; window.__snap();
  }, [a.id, b.id, emA, emB]);
  await espera(pg, 3000);
  const novas = await pg.evaluate(() => window.__escritas);
  assert.deepEqual(novas.filter((e) => e.id === a.id).map((e) => e.patch), [{ favorito: true, emF: emA }], "a: a desta carteira é mais nova, grava de novo");
  assert.equal(novas.filter((e) => e.id === b.id).length, 0, "b: a da outra é mais nova, fica");
  assert.equal(await (await cartao(pg, b)).locator(".heart").getAttribute("aria-pressed"), "false");
  assert.equal(as.valores().length, 2, "a nova gravação não vira linha repetida na planilha");
  assert.deepEqual(pg.erros, []);
});

test("estresse: carteira fechada com a gravação a caminho: a linha vai à planilha se o banco tem a marca, e sai se não tem", async () => {
  const as = carrega();
  const [a, b] = livres();
  const em = "2026-11-29T10:00:00.000Z";
  const fila = [
    { em, id: a.id, nome: a.nome, antes: N, depois: { ...N, favorito: true }, p: 1, t: Date.now() }, // a gravação chegou (marcaEm no cupom)
    { em, id: b.id, nome: b.nome, antes: N, depois: { ...N, favorito: true }, p: 1, t: Date.now() - 120000 }, // não chegou, e já faz 2 min
  ];
  const pg = await abrir({
    ...carteiraCom(as, { planilha: "P", aplicadoAte: "" }, `if (!sessionStorage.getItem("__f")) { localStorage.setItem("cupons-em-dobro:carteira-para-planilha:v1", ${JSON.stringify(JSON.stringify(fila))}); sessionStorage.setItem("__f", "1"); }`),
    ajustar: (docs) => { const d = docs.find((y) => y.id === a.id); d.favorito = true; d.emF = em; },
  });
  await espera(pg, 1800);
  assert.deepEqual(as.valores().map((l) => [l[1], l[0], l[5]]), [[a.id, em, "carteira"]]);
  assert.deepEqual(await pg.evaluate(() => JSON.parse(localStorage.getItem("cupons-em-dobro:carteira-para-planilha:v1"))), []);
  assert.deepEqual(pg.erros, []);
});

test("estresse: gravar o usado não apaga a hora do favorito que outra carteira acabou de gravar (emF e emU separados)", async () => {
  const as = carrega();
  const c = livres()[0];
  const pg = await abrir({ ...carteiraCom(as, { planilha: "P", aplicadoAte: "" }) });
  await espera(pg, 500);
  const card = await cartao(pg, c);
  await card.locator('[data-act="use"]').click();
  await espera(pg, 300);
  const patch = (await pg.evaluate((id) => window.__escritas.find((e) => e.id === id), c.id)).patch;
  assert.deepEqual(Object.keys(patch).sort(), ["emU", "usado", "usadoEm"], "só o usado e a hora dele: emF da outra carteira fica como está");
  assert.deepEqual(pg.erros, []);
});

test("estresse: duas abas do site no mesmo aparelho: a marca de uma não apaga a da outra (sem planilha)", async () => {
  const [a, b] = livres();
  const o = { site: true, semBanco: true, snapshot: snapshot(), init: `if (!sessionStorage.getItem("__ok") && !localStorage.getItem("cupons-em-dobro:site-marcas:v1")) { localStorage.setItem("cupons-em-dobro:site-marcas:v1", '{"ligado":true}'); sessionStorage.setItem("__ok", "1"); }` };
  const pg = await abrir(o);
  const pg2 = await abrir({ ...o, contexto: pg.context() });
  await (await cartao(pg, a)).locator(".heart").click(); await espera(pg, 200);
  await (await cartao(pg2, b)).locator(".heart").click(); await espera(pg2, 200);
  assert.equal(await (await cartao(pg2, a)).locator(".heart").getAttribute("aria-pressed"), "true", "a outra aba mostra a marca");
  await pg.close();
  await pg2.reload(); await pg2.waitForSelector(".ticket"); await espera(pg2, 300);
  assert.deepEqual((await estado(pg2)).log.map((l) => l.id).sort(), [a.id, b.id].sort());
  for (const c of [a, b]) assert.equal(await (await cartao(pg2, c)).locator(".heart").getAttribute("aria-pressed"), "true", c.nome);
  assert.deepEqual(pg2.erros, []);
});

test("estresse: duas abas do site, sem rede: as duas marcas chegam à planilha quando a rede volta", async () => {
  const as = carrega();
  const [a, b] = livres();
  let off = true;
  const o = { site: true, semBanco: true, snapshot: snapshot(), antes: (p) => ligar(p, as, { offline: () => off }) };
  const pg = await abrir({ ...o, init: comPlanilha() });
  const pg2 = await abrir({ ...o, contexto: pg.context() });
  await (await cartao(pg, a)).locator(".heart").click(); await espera(pg, 200);
  await (await cartao(pg2, b)).locator(".heart").click(); await espera(pg2, 200);
  await pg.close();
  off = false;
  await sincroniza(pg2); await pg2.evaluate(() => dispatchEvent(new Event("online"))); await espera(pg2, 600);
  assert.deepEqual([...new Set(as.valores().map((l) => l[1]))].sort(), [a.id, b.id].sort());
  assert.deepEqual((await estado(pg2)).fila, []);
  assert.deepEqual(pg2.erros, []);
});

test("estresse: duas abas da carteira com o conector fora do ar: a fila de uma não apaga a da outra", async () => {
  const as = carrega();
  const [a, b] = livres();
  const opc = carteiraCom(as, { planilha: "P", aplicadoAte: "" }, "Object.defineProperty(window, '__falhaAnexo', { get: () => !localStorage.getItem('__depois') });");
  const pg = await abrir(opc);
  const pg2 = await abrir({ ...opc, contexto: pg.context() });
  await espera(pg, 500);
  await (await cartao(pg, a)).locator(".heart").click(); await espera(pg, 1200);
  await (await cartao(pg2, b)).locator(".heart").click(); await espera(pg2, 1200);
  assert.equal(as.valores().length, 0, "o conector falhou");
  await pg.close();
  await pg2.evaluate(() => { localStorage.setItem("__depois", "1"); document.dispatchEvent(new Event("visibilitychange")); });
  await espera(pg2, 1500);
  assert.deepEqual([...new Set(as.valores().map((l) => l[1]))].sort(), [a.id, b.id].sort());
  assert.deepEqual(pg2.erros, []);
});

test("estresse: duas abas do site com cópias diferentes: a aba da cópia velha não desfaz a marca que a nova já traz", async () => {
  const c = livres()[0];
  const snap = snapshot();
  const o = { site: true, semBanco: true, snapshot: snap, init: `if (!localStorage.getItem("cupons-em-dobro:site-marcas:v1")) localStorage.setItem("cupons-em-dobro:site-marcas:v1", '{"ligado":true}');` };
  const pg = await abrir(o);
  await (await cartao(pg, c)).locator(".heart").click(); await espera(pg, 200);
  const em = (await estado(pg)).log[0].em;
  // publicação: a cópia nova já traz o favorito (e a hora dele); a outra aba abre com ela
  Object.assign(snap, { geradoEm: "2026-11-29", marcasEm: { [c.id]: { F: em } } });
  snap.cupons = snap.cupons.map((x) => (x.id === c.id ? { ...x, favorito: true } : x));
  const pg2 = await abrir({ ...o, contexto: pg.context() });
  await espera(pg, 500);
  assert.equal(await (await cartao(pg, c)).locator(".heart").getAttribute("aria-pressed"), "true", "a aba velha continua com o favorito");
  assert.equal(await (await cartao(pg2, c)).locator(".heart").getAttribute("aria-pressed"), "true");
  assert.deepEqual([...pg.erros, ...pg2.erros], []);
});

test("estresse: carteira com o relógio atrasado: a linha dela chega depois da marca do site que entrou desde a última leitura", async () => {
  const as = carrega();
  const [a, c] = livres();
  // relógio do computador 1 hora atrasado
  const pg = await abrir(carteiraCom(as, { planilha: "P", aplicadoAte: "" }, "const __n = Date.now.bind(Date); Date.now = () => __n() - 3600000;"));
  await espera(pg, 800); // primeira leitura (planilha vazia)
  deOutro(as, [new Date().toISOString(), a, {}, { favorito: true }]); // chega depois da leitura
  const rec = as.valores()[0][6];
  await (await cartao(pg, c)).locator(".heart").click();
  await espera(pg, 1500);
  const minha = as.valores().find((l) => l[5] === "carteira");
  assert.ok(minha, "a carteira anotou");
  assert.ok(minha[6] > rec, `a chegada da carteira (${minha[6]}) vem depois da do site (${rec}): quem já leu a do site, lendo dela em diante, acha a da carteira`);
  // e um aparelho que leu até a marca do site acha a da carteira (corte com a folga de 15 min)
  const desde = new Date(Date.parse(rec) - 15 * 60000).toISOString();
  assert.ok(as.get({ desde }).marcas.some((m) => m.id === c.id));
  assert.deepEqual(pg.erros, []);
});

test("estresse: a carteira lê só o fim da planilha depois da primeira leitura (e tudo de novo se linhas sumirem)", async () => {
  const as = carrega();
  const [a, b] = livres();
  deOutro(as, ...Array.from({ length: 60 }, (_, i) => [new Date(Date.now() - 600000 + i).toISOString(), a, {}, { favorito: i % 2 === 0 }]));
  const pg = await abrir(carteiraCom(as, { planilha: "P", aplicadoAte: "" }));
  await espera(pg, 1000);
  deOutro(as, [new Date().toISOString(), b, {}, { favorito: true }]);
  await sincroniza(pg); await espera(pg, 1000);
  const leituras = (await pg.evaluate(() => window.__chamadas)).filter((x) => x.tool === "get_values").map((x) => x.input.range);
  assert.equal(leituras[0], "marcas!A2:G");
  assert.ok(leituras.slice(1).every((r) => r !== "marcas!A2:G"), `só o fim: ${leituras}`);
  assert.equal(await (await cartao(pg, b)).locator(".heart").getAttribute("aria-pressed"), "true", "a marca nova chegou");
  // alguém apagou 50 linhas à mão: a leitura do fim volta vazia e a carteira lê a aba inteira de novo
  as.linhas().splice(1, 50);
  const c3 = livres()[2];
  deOutro(as, [new Date().toISOString(), c3, {}, { favorito: true }]);
  await sincroniza(pg); await espera(pg, 1500);
  assert.equal(await (await cartao(pg, c3)).locator(".heart").getAttribute("aria-pressed"), "true", "depois de linhas apagadas");
  assert.deepEqual(pg.erros, []);
});


test("estresse: linha da carteira com o relógio adiantado (chegada no futuro) não faz o site parar de ler as marcas novas", async () => {
  const as = carrega();
  const [a, b] = livres();
  const futuro = new Date(Date.now() + 90 * 60000).toISOString(); // carteira 90 minutos adiantada
  as.anexa([[futuro, a.id, a.nome, JSON.stringify(N), JSON.stringify({ ...N, favorito: true }), "carteira", futuro]]);
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), init: comPlanilha(), antes: (p) => ligar(p, as) });
  await espera(pg, 300);
  assert.equal(await (await cartao(pg, a)).locator(".heart").getAttribute("aria-pressed"), "true");
  deOutro(as, [new Date().toISOString(), b, {}, { favorito: true }]); // chega agora, pelo relógio do Google
  await sincroniza(pg); await espera(pg, 300);
  assert.equal(await (await cartao(pg, b)).locator(".heart").getAttribute("aria-pressed"), "true", "a marca que chegou depois também");
  assert.deepEqual(pg.erros, []);
});

test("estresse: gravação da outra carteira que chega depois da confirmação desta, com hora menor, também é corrigida", async () => {
  const as = carrega();
  const a = livres()[0];
  const pg = await abrir({ ...carteiraCom(as, { planilha: "P", aplicadoAte: "" }) });
  await espera(pg, 500);
  await (await cartao(pg, a)).locator('[data-act="use"]').click();
  await espera(pg, 3000); // o banco já confirmou a gravação desta carteira
  const emU = await pg.evaluate(() => window.__escritas.at(-1).patch.emU);
  // a da outra carteira (relógio atrasado, sem ter visto), mais lenta, chega agora e passa por cima
  await pg.evaluate(([id, em]) => {
    Object.assign(window.__docs.find((d) => d.id === id), { usado: false, usadoEm: null, emU: new Date(Date.parse(em) - 3600000).toISOString() });
    window.__escritas.length = 0; window.__snap();
  }, [a.id, emU]);
  await espera(pg, 5000);
  const novas = await pg.evaluate(() => window.__escritas.map((e) => e.patch));
  assert.ok(novas.some((p) => p.usado === true && p.emU === emU), `regravou a marca de hora maior: ${JSON.stringify(novas)}`);
  assert.deepEqual(pg.erros, []);
});

test("estresse: banco para trás de uma carteira (gravação concorrente, a outra fechou): a carteira confere pela planilha e corrige", async () => {
  const as = carrega();
  const [a, b] = livres();
  const t = Date.now();
  const em1 = new Date(t - 5000).toISOString(), em2 = new Date(t - 4000).toISOString();
  // a outra carteira marcou a como usado (em2) e b como favorito; no banco ficou a gravação mais velha (em1) de a, e b certo
  as.anexa([
    [em1, a.id, a.nome, JSON.stringify(N), JSON.stringify({ ...N, usado: true, usadoEm: "2026-11-29" }), "carteira", em1],
    [em2, a.id, a.nome, JSON.stringify({ ...N, usado: true, usadoEm: "2026-11-29" }), JSON.stringify(N), "carteira", em2],
    [em2, b.id, b.nome, JSON.stringify(N), JSON.stringify({ ...N, favorito: true }), "carteira", em2],
  ]);
  const pg = await abrir({ ...carteiraCom(as, { planilha: "P", aplicadoAte: "" }, `window.__docs = window.__docs.map((x) => x.id === ${JSON.stringify(a.id)} ? { ...x, usado: true, usadoEm: "2026-11-29", emU: ${JSON.stringify(em1)} } : x.id === ${JSON.stringify(b.id)} ? { ...x, favorito: true, emF: ${JSON.stringify(em2)} } : x);`), prefs: { status: "todos" } });
  await espera(pg, 1500);
  const esc = await pg.evaluate(() => window.__escritas.map((e) => [e.id, e.patch]));
  assert.deepEqual(esc.filter(([id]) => id === a.id).map(([, p]) => p), [{ usado: false, usadoEm: null, emU: em2 }], "a: grava a marca mais nova da planilha");
  assert.equal(esc.filter(([id]) => id === b.id).length, 0, "b: o banco já está certo");
  assert.equal(await (await cartao(pg, a)).evaluate((x) => x.classList.contains("is-used")), false);
  assert.equal(as.valores().length, 3, "a correção não vira linha nova");
  assert.deepEqual(pg.erros, []);
});

test("estresse: linhas estragadas à mão na planilha são ignoradas (carteira e site), sem travar a leitura", async () => {
  const as = carrega();
  const [a, b, c] = livres();
  const ok = new Date(Date.now() - 60000).toISOString();
  as.anexa([
    [ok, a.id, a.nome, JSON.stringify(N), "5", "mão", ok], // depois estragado: antes valia como "sem marca"
    ["lixo", b.id, b.nome, JSON.stringify(N), JSON.stringify({ ...N, favorito: true }), "mão", ok], // hora "lixo" vencia tudo
    [ok, c.id, c.nome, JSON.stringify(N), JSON.stringify({ ...N, favorito: true }), "mão", "lixo"], // chegada "lixo" virava o corte
    [ok, c.id, c.nome, JSON.stringify(N), '{"favorito":"true","usado":false,"usadoEm":null}', "mão", ok],
  ]);
  const pg = await abrir({ ...carteiraCom(as, { planilha: "P", aplicadoAte: "" }, `window.__docs = window.__docs.map((x) => x.id === ${JSON.stringify(a.id)} ? { ...x, favorito: true } : x);`) });
  await espera(pg, 1200);
  assert.equal(await (await cartao(pg, a)).locator(".heart").getAttribute("aria-pressed"), "true", "a: o favorito continua");
  assert.equal(await (await cartao(pg, b)).locator(".heart").getAttribute("aria-pressed"), "false", "b: hora estragada não vale");
  assert.equal(await (await cartao(pg, c)).locator(".heart").getAttribute("aria-pressed"), "false", "c: chegada estragada e sim/não em texto não valem");
  const cfg = await pg.evaluate(() => window.__userDocs.site);
  assert.ok(!cfg.aplicadoAte || /^\d{4}-\d\d-\d\dT/.test(cfg.aplicadoAte), `aplicadoAte: ${cfg.aplicadoAte}`);
  // uma marca boa que chega depois ainda é lida
  deOutro(as, [new Date().toISOString(), b, {}, { favorito: true }]);
  await sincroniza(pg); await espera(pg, 1500);
  assert.equal(await (await cartao(pg, b)).locator(".heart").getAttribute("aria-pressed"), "true", "a marca boa que chegou depois");
  // o site também ignora as estragadas e não guarda "lixo" como até onde leu
  const site = await abrir({ site: true, semBanco: true, snapshot: snapshot(), init: comPlanilha(), antes: (p) => ligar(p, as) });
  await espera(site, 400);
  assert.equal(await (await cartao(site, c)).locator(".heart").getAttribute("aria-pressed"), "false");
  assert.equal(await (await cartao(site, b)).locator(".heart").getAttribute("aria-pressed"), "true");
  assert.match((await estado(site)).lidoAte, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  assert.deepEqual([...pg.erros, ...site.erros], []);
});

test("estresse: linha de carteira mais nova que já bate com o banco também barra marca do site mais velha", async () => {
  const as = carrega();
  const a = livres()[0];
  const t = Date.now();
  const site = new Date(t - 9000).toISOString(), cart = new Date(t - 5000).toISOString();
  // o banco está sem favorito (como a carteira deixou às t-5s, mas sem a hora gravada, versão antiga);
  // a marca do site, mais velha, favoritou
  as.anexa([[cart, a.id, a.nome, JSON.stringify({ ...N, favorito: true }), JSON.stringify(N), "carteira", cart]]);
  deOutro(as, [site, a, {}, { favorito: true }]);
  const pg = await abrir(carteiraCom(as, { planilha: "P", aplicadoAte: "" }));
  await espera(pg, 1200);
  assert.equal(await (await cartao(pg, a)).locator(".heart").getAttribute("aria-pressed"), "false");
  assert.deepEqual(pg.erros, []);
});

test("estresse: banco recua depois de a carteira decidir uma marca do site (gravação concorrente com hora menor): ela decide de novo", async () => {
  const as = carrega();
  const a = livres()[0];
  const emSite = new Date(Date.now() - 4000).toISOString();
  deOutro(as, [emSite, a, { usado: true, usadoEm: "2026-11-29" }, {}]); // o site desmarcou o usado
  const pg = await abrir({ ...carteiraCom(as, { planilha: "P", aplicadoAte: "" }), prefs: { status: "todos" } });
  await espera(pg, 1200); // banco sem usado: "igual", e a hora fica em aplicados
  assert.equal((await pg.evaluate(() => window.__userDocs.site)).aplicados[a.id].U, emSite);
  // chega a gravação de outra carteira, feita antes de ela ver a do site: usado, com hora menor
  await pg.evaluate(([id, em]) => {
    Object.assign(window.__docs.find((d) => d.id === id), { usado: true, usadoEm: "2026-11-29", emU: new Date(Date.parse(em) - 2000).toISOString() });
    window.__escritas.length = 0; window.__snap();
  }, [a.id, emSite]);
  await sincroniza(pg); await espera(pg, 1500);
  const esc = await pg.evaluate(() => window.__escritas.map((e) => [e.id, e.patch]));
  assert.deepEqual(esc.filter(([id]) => id === a.id).map(([, p]) => p), [{ usado: false, usadoEm: null, emU: emSite }]);
  assert.deepEqual(pg.erros, []);
});

test("estresse: duas carteiras com a mesma hora e valores diferentes: o desempate é o mesmo em todo lugar (sem regravar para sempre)", async () => {
  const as = carrega();
  const a = livres()[0];
  const em = new Date(Date.now() - 5000).toISOString();
  const U = { ...N, usado: true, usadoEm: "2026-11-29" };
  as.anexa([
    [em, a.id, a.nome, JSON.stringify(N), JSON.stringify(U), "carteira", em],
    [em, a.id, a.nome, JSON.stringify(U), JSON.stringify(N), "carteira", em],
  ]);
  // no banco ficou o "não usado", com a mesma hora: pelo desempate vence o "usado" ({"usado":true…} > {"usado":false…})
  const pg = await abrir({ ...carteiraCom(as, { planilha: "P", aplicadoAte: "" }, `window.__docs = window.__docs.map((x) => x.id === ${JSON.stringify(a.id)} ? { ...x, usado: false, usadoEm: null, emU: ${JSON.stringify(em)} } : x);`), prefs: { status: "todos" } });
  await espera(pg, 1500);
  await sincroniza(pg); await espera(pg, 4000);
  const esc = await pg.evaluate(() => window.__escritas.map((e) => [e.id, e.patch]));
  assert.deepEqual(esc.filter(([id]) => id === a.id).map(([, p]) => p), [{ usado: true, usadoEm: "2026-11-29", emU: em }], "uma gravação só");
  assert.deepEqual(pg.erros, []);
});

test("estresse: carteira com o relógio adiantado anota a chegada pela hora do Google, não no futuro", async () => {
  const as = carrega();
  const [a, b] = livres();
  deOutro(as, [new Date().toISOString(), a, {}, { favorito: true }]); // uma linha do site, com a chegada do Google
  const pg = await abrir(carteiraCom(as, { planilha: "P", aplicadoAte: "" }, "const __n = Date.now.bind(Date); Date.now = () => __n() + 90 * 60000;"));
  await espera(pg, 800);
  await (await cartao(pg, b)).locator(".heart").click();
  await espera(pg, 1500);
  const minha = as.valores().find((l) => l[5] === "carteira" && l[1] === b.id);
  assert.ok(minha, "a carteira anotou");
  const adiante = Date.parse(minha[6]) - Date.now();
  assert.ok(adiante < 60000, `chegada ${minha[6]}: ${Math.round(adiante / 60000)} min no futuro`);
  assert.ok(minha[6] > as.valores()[0][6], "e depois da linha do site");
  assert.deepEqual(pg.erros, []);
});

test("estresse: aparelho com o relógio adiantado e linha de carteira com chegada no futuro: o site continua lendo (limite pela hora do Google)", async () => {
  const as = carrega();
  const [a, b] = livres();
  const futuro = new Date(Date.now() + 90 * 60000).toISOString();
  deOutro(as, [new Date(Date.now() - 1000).toISOString(), a, {}, { usado: true, usadoEm: "2026-11-29" }]);
  const sinc = as.valores()[0][6]; // a cópia publicada leu até aqui
  as.anexa([[futuro, a.id, a.nome, JSON.stringify({ ...N, usado: true, usadoEm: "2026-11-29" }), JSON.stringify({ ...N, usado: true, usadoEm: "2026-11-29", favorito: true }), "carteira", futuro]]);
  // este aparelho está um dia adiantado: o limite pelo próprio relógio não segura
  const pg = await abrir({ site: true, semBanco: true, dataServidor: true, snapshot: snapshot({ sincronizadoAte: sinc }), init: `const __n = Date.now.bind(Date); Date.now = () => __n() + 86400000; ${comPlanilha()}`, antes: (p) => ligar(p, as) });
  await espera(pg, 400);
  deOutro(as, [new Date(Date.now() + 86400000 + 5000).toISOString(), b, {}, { favorito: true }]); // chega agora, pelo relógio do Google
  await sincroniza(pg); await espera(pg, 400);
  assert.equal(await (await cartao(pg, b)).locator(".heart").getAttribute("aria-pressed"), "true", "a marca que chegou depois");
  assert.ok((await estado(pg)).lidoAte < futuro, "até onde leu não ficou no futuro");
  assert.deepEqual(pg.erros, []);
});

test("estresse: carteira aberta pela lista guardada, sem banco: a marca feita e a página fechada antes de o banco chegar não se perdem", async () => {
  const as = carrega();
  const c = livres()[0];
  // fase 1: banco normal (a carteira guarda a lista no aparelho); fase 2: banco não responde; fase 3: volta
  const opc = carteiraCom(as, { planilha: "P", aplicadoAte: "" }, "window.__atrasoBanco = sessionStorage.getItem('fase') === '2' ? 600000 : 0;");
  const pg = await abrir(opc);
  await espera(pg, 2500);
  await pg.evaluate(() => sessionStorage.setItem("fase", "2"));
  await pg.reload(); await pg.waitForSelector(".ticket"); await espera(pg, 300);
  await (await cartao(pg, c)).locator(".heart").click();
  await espera(pg, 1500);
  await pg.evaluate(() => sessionStorage.setItem("fase", "3"));
  await pg.reload(); await pg.waitForSelector(".ticket"); await espera(pg, 2500);
  const esc = await pg.evaluate(() => window.__escritas.map((e) => [e.id, e.patch]));
  assert.ok(esc.some(([id, p]) => id === c.id && p.favorito === true), `o favorito chegou ao banco: ${JSON.stringify(esc)}`);
  assert.equal(await (await cartao(pg, c)).locator(".heart").getAttribute("aria-pressed"), "true");
  assert.ok(as.valores().some((l) => l[1] === c.id && l[5] === "carteira"), "e à planilha");
  assert.deepEqual(pg.erros, []);
});

test("estresse: banco que demora mais de 1 minuto a chegar: a linha da carteira ainda vai à planilha", async () => {
  const as = carrega();
  const c = livres()[0];
  const opc = carteiraCom(as, { planilha: "P", aplicadoAte: "" }, "window.__atrasoBanco = sessionStorage.getItem('fase') === '2' ? 4000 : 0; if (sessionStorage.getItem('fase') === '2') { const __n = Date.now.bind(Date); const t0 = __n(); Date.now = () => __n() + (__n() - t0 > 1500 ? 90000 : 0); }");
  const pg = await abrir(opc);
  await espera(pg, 2500);
  await pg.evaluate(() => sessionStorage.setItem("fase", "2"));
  await pg.reload(); await pg.waitForSelector(".ticket"); await espera(pg, 300);
  await (await cartao(pg, c)).locator(".heart").click(); // o relógio "pula" 90 s antes de o banco chegar
  await espera(pg, 7000);
  assert.ok((await pg.evaluate(() => window.__escritas)).some((e) => e.id === c.id && e.patch.favorito === true), "o banco recebeu");
  assert.ok(as.valores().some((l) => l[1] === c.id && l[5] === "carteira"), "e a planilha também");
  assert.deepEqual(pg.erros, []);
});

test("estresse: marca guardada sem banco, mais velha que a que outro aparelho gravou depois: não passa por cima", async () => {
  const as = carrega();
  const c = livres()[0];
  const depois = new Date(Date.now() + 3600000).toISOString(); // outro aparelho desfavoritou mais tarde
  const opc = carteiraCom(as, { planilha: "P", aplicadoAte: "" }, `window.__atrasoBanco = sessionStorage.getItem('fase') === '2' ? 600000 : 0;
    if (sessionStorage.getItem('fase') === '3') window.__docs = window.__docs.map((x) => x.id === ${JSON.stringify(c.id)} ? { ...x, favorito: false, emF: ${JSON.stringify(depois)} } : x);`);
  const pg = await abrir(opc);
  await espera(pg, 2500);
  await pg.evaluate(() => sessionStorage.setItem("fase", "2"));
  await pg.reload(); await pg.waitForSelector(".ticket"); await espera(pg, 300);
  await (await cartao(pg, c)).locator(".heart").click();
  await espera(pg, 500);
  await pg.evaluate(() => sessionStorage.setItem("fase", "3"));
  await pg.reload(); await pg.waitForSelector(".ticket"); await espera(pg, 2500);
  assert.deepEqual((await pg.evaluate(() => window.__escritas)).filter((e) => e.id === c.id), []);
  assert.equal(await (await cartao(pg, c)).locator(".heart").getAttribute("aria-pressed"), "false");
  assert.equal(await pg.evaluate(() => localStorage.getItem("cupons-em-dobro:carteira-pendentes:v1")), null, "sai da fila guardada");
  assert.deepEqual(pg.erros, []);
});

test("estresse: marca feita na mesma abertura, antes de o banco chegar, mais velha que a do banco: não passa por cima", async () => {
  const as = carrega();
  const c = livres()[0];
  const depois = new Date(Date.now() + 3600000).toISOString(); // outro aparelho desfavoritou depois (hora maior)
  const opc = carteiraCom(as, { planilha: "P", aplicadoAte: "" }, `window.__atrasoBanco = sessionStorage.getItem('fase') === '2' ? 2500 : 0;
    if (sessionStorage.getItem('fase') === '2') window.__docs = window.__docs.map((x) => x.id === ${JSON.stringify(c.id)} ? { ...x, favorito: false, emF: ${JSON.stringify(depois)} } : x);`);
  const pg = await abrir(opc);
  await espera(pg, 2500);
  await pg.evaluate(() => sessionStorage.setItem("fase", "2"));
  await pg.reload(); await pg.waitForSelector(".ticket"); await espera(pg, 200);
  await (await cartao(pg, c)).locator(".heart").click(); // ainda sem banco
  await espera(pg, 4000);
  assert.deepEqual((await pg.evaluate(() => window.__escritas)).filter((e) => e.id === c.id).map((e) => e.patch), []);
  assert.equal(await (await cartao(pg, c)).locator(".heart").getAttribute("aria-pressed"), "false");
  assert.deepEqual(pg.erros, []);
});
