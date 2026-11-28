// Planilha de marcas do site (scripts/site/planilha.gs): o site grava cada marca na hora e lê as dos outros
// aparelhos; a carteira lê a aba pelo conector Google Sheets e aplica no banco.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { abrir, fechar, cupons, abrirFiltros, fecharFiltros, espera, texto } = require("./lib/pagina");

after(fechar);

const URL = "https://script.google.com/macros/s/TESTE_123/exec";
const N = { favorito: false, usado: false, usadoEm: null };
const snapshot = (extra = {}) => ({ geradoEm: "2026-11-28", ...extra, cupons: cupons() });

// Apps Script falso: guarda os POST e responde ao GET com `remotas`
async function appsScript(pg, remotas = [], { offline = false } = {}) {
  const posts = [];
  const cors = { "access-control-allow-origin": "*" };
  await pg.route(`${URL}**`, async (r) => {
    if (offline) return r.abort("internetdisconnected");
    if (r.request().method() === "POST") {
      const d = JSON.parse(r.request().postData());
      posts.push(d);
      return r.fulfill({ contentType: "application/json", headers: cors, body: JSON.stringify({ ok: true, gravadas: d.marcas.length }) });
    }
    const desde = new globalThis.URL(r.request().url()).searchParams.get("desde") || "";
    return r.fulfill({ contentType: "application/json", headers: cors, body: JSON.stringify({ ok: true, marcas: remotas.filter((m) => m.em > desde) }) });
  });
  return posts;
}
async function ligaComPlanilha(pg, url = URL) {
  await abrirFiltros(pg);
  await pg.click("#site-marcar");
  await espera(pg, 50);
  await pg.fill("#site-url", url);
  await pg.click("#site-url-ok");
  await espera(pg, 200);
}

test("site: com o endereço da planilha, cada marca vai na hora e a fila fica vazia", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00" });
  const posts = await appsScript(pg);
  // marca feita antes de ligar a planilha também vai
  await abrirFiltros(pg); await pg.click("#site-marcar"); await fecharFiltros(pg);
  const [a, b] = await pg.$$eval("#grid .ticket", (t) => t.slice(0, 2).map((x) => x.dataset.id));
  await pg.locator(`#grid .ticket[data-id="${a}"] .heart`).click();
  await espera(pg, 50);
  await abrirFiltros(pg);
  assert.equal(await pg.$eval("#site-planilha", (e) => e.hidden), false);
  await pg.fill("#site-url", URL);
  await pg.click("#site-url-ok");
  await espera(pg, 300);
  assert.match(await texto(pg, "#toast-msg"), /Planilha ligada/);
  await fecharFiltros(pg);
  await pg.locator(`#grid .ticket[data-id="${b}"] [data-act="use"]`).click();
  await espera(pg, 300);
  const enviadas = posts.flatMap((p) => p.marcas);
  assert.deepEqual(enviadas.map((m) => m.id), [a, b]);
  assert.deepEqual(enviadas[1].depois, { favorito: enviadas[1].antes.favorito, usado: true, usadoEm: "2026-11-28" });
  assert.ok(posts.every((p) => /^[a-z0-9]{3,}$/.test(p.aparelho)), "identificador do aparelho");
  assert.equal(await pg.$eval("#site-envio", (e) => e.hidden), true, "nada na fila");
  assert.match(await texto(pg, "#notice"), /vão para a planilha na hora/);
  const s = await pg.evaluate(() => JSON.parse(localStorage.getItem("cupons-em-dobro:site-marcas:v1")));
  assert.equal(s.url, URL);
  assert.deepEqual(s.fila, []);
  assert.deepEqual(pg.erros, []);
});

test("site: marcas de outro aparelho chegam pela planilha; a mais recente vale", async () => {
  const todos = cupons();
  const alvo = todos.find((c) => !c.favorito && !c.usado);
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot({ sincronizadoAte: "2026-11-28T08:00:00.000Z" }), data: "2026-11-28T12:00:00",
    init: `localStorage.setItem("cupons-em-dobro:site-marcas:v1", ${JSON.stringify(JSON.stringify({ ligado: true, marcas: {}, url: URL, fila: [] }))})` });
  await appsScript(pg, [
    { em: "2026-11-28T07:00:00.000Z", id: alvo.id, antes: N, depois: { ...N, usado: true, usadoEm: "2026-11-27" } }, // já na cópia: ignorada
    { em: "2026-11-28T10:00:00.000Z", id: alvo.id, antes: N, depois: { ...N, favorito: true } },
  ]);
  await pg.reload(); await pg.waitForSelector(".ticket"); await espera(pg, 500);
  const sel = `#grid .ticket[data-id="${alvo.id}"]`;
  const card = await pg.$(sel) || (await (async () => { await pg.fill("#q", alvo.nome); await espera(pg, 250); return pg.$(sel); })());
  assert.ok(card, "continua disponível (a marca antiga de usado foi ignorada)");
  assert.equal(await pg.getAttribute(`${sel} .heart`, "aria-pressed"), "true");
  assert.equal(await pg.$eval("#site-envio", (e) => e.hidden), true, "marca remota não conta como pendente");
  assert.deepEqual(pg.erros, []);
});

test("site: sem conexão com a planilha, a marca fica na fila e o aviso diz quantas faltam", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00" });
  await appsScript(pg, [], { offline: true });
  await ligaComPlanilha(pg);
  await fecharFiltros(pg);
  await pg.locator("#grid .ticket .heart").first().click();
  await espera(pg, 400);
  assert.match(await texto(pg, "#site-envio"), /^1 marca deste aparelho ainda não chegou à planilha: sem conexão/);
  const s = await pg.evaluate(() => JSON.parse(localStorage.getItem("cupons-em-dobro:site-marcas:v1")));
  assert.equal(s.fila.length, 1);
  // a rede volta
  await pg.unroute(`${URL}**`);
  const posts = await appsScript(pg);
  await pg.evaluate(() => dispatchEvent(new Event("online")));
  await espera(pg, 400);
  assert.equal(posts.length, 1);
  assert.equal(await pg.$eval("#site-envio", (e) => e.hidden), true);
});

test("site: endereço que não é de aplicativo da Web do Apps Script é recusado", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot() });
  await ligaComPlanilha(pg, "https://exemplo.com/planilha");
  assert.match(await texto(pg, "#toast-msg"), /Endereço inválido/);
  const s = await pg.evaluate(() => JSON.parse(localStorage.getItem("cupons-em-dobro:site-marcas:v1")));
  assert.equal(s.url, "");
});

test("carteira: aplica as marcas novas da planilha (o site vence; usado vence em conflito) e guarda até onde aplicou", async () => {
  const todos = cupons();
  const livres = todos.filter((c) => !c.favorito && !c.usado);
  const [a, b, c, d] = livres;
  const j = JSON.stringify;
  const linhas = [
    ["2026-11-27T10:00:00.000Z", d.id, d.nome, j(N), j({ ...N, favorito: true })], // antes de aplicadoAte: ignorada
    ["2026-11-28T10:00:00.000Z", a.id, a.nome, j(N), j({ ...N, favorito: true })],
    ["2026-11-28T10:01:00.000Z", b.id, b.nome, j(N), j({ ...N, usado: true, usadoEm: "2026-11-28" })],
    // a carteira já marcou c como usado em 26/11; o site, em 28/11 (antes: disponível): conflito, data mais antiga
    ["2026-11-28T10:02:00.000Z", c.id, c.nome, j(N), j({ ...N, usado: true, usadoEm: "2026-11-28" })],
  ];
  const pg = await abrir({
    data: "2026-11-28T12:00:00",
    ajustar: (docs) => { const x = docs.find((y) => y.id === c.id); x.usado = true; x.usadoEm = "2026-11-26"; },
    init: `window.__userDocs = { site: { planilha: "PLANILHA_ID", aplicadoAte: "2026-11-27T12:00:00.000Z" } };
      window.__chamadas = [];
      window.__mcp = { callTool: async (server, tool, input) => { window.__chamadas.push({ server, tool, input }); return { payload: { range: "marcas!A2:E", values: ${j(linhas)} } }; } };`,
  });
  await espera(pg, 600);
  const chamadas = await pg.evaluate(() => window.__chamadas);
  assert.deepEqual(chamadas[0], { server: "Google Sheets", tool: "get_values", input: { spreadsheetId: "PLANILHA_ID", range: "marcas!A2:E" } });
  const esc = await pg.evaluate(() => window.__escritas);
  const por = Object.fromEntries(esc.map((e) => [e.id, e.patch]));
  assert.deepEqual(por[a.id], { favorito: true });
  assert.deepEqual(por[b.id], { usado: true, usadoEm: "2026-11-28" });
  assert.equal(por[c.id], undefined, "c continua usado em 26/11 (nada a gravar)");
  assert.equal(por[d.id], undefined, "linha já aplicada");
  assert.deepEqual(await pg.evaluate(() => window.__escritasUser), [{ id: "site", patch: { aplicadoAte: "2026-11-28T10:02:00.000Z" } }]);
  assert.match(await texto(pg, "#toast-msg"), /^2 marcas feitas no site foram aplicadas na carteira\.$/);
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
