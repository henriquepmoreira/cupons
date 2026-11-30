// Marcar no site (GitHub Pages): opção "Marcar neste aparelho", marcas guardadas no aparelho,
// "Enviar marcas" e a cópia nova (marcasEm) por cima do que estava no aparelho.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const { abrir, fechar, cupons, abrirFiltros, fecharFiltros, espera, texto } = require("./lib/pagina");

after(fechar);

const snapshot = (extra = {}) => ({ geradoEm: "2026-11-28", ...extra, cupons: cupons() });
const marcas = (pg) => pg.evaluate(() => JSON.parse(localStorage.getItem("cupons-em-dobro:site-marcas:v1") || "null"));
async function liga(pg) {
  await abrirFiltros(pg);
  await pg.click("#site-marcar");
  await espera(pg, 100);
  await fecharFiltros(pg);
}

test("site: modo leitura por padrão; ligar libera ♥ e usado, que ficam no aparelho e voltam ao recarregar", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00" });
  await abrirFiltros(pg);
  assert.equal(await pg.$eval("#site-marcar", (b) => b.hidden), false);
  assert.equal(await pg.getAttribute("#site-marcar", "aria-pressed"), "false");
  await fecharFiltros(pg);
  assert.equal(await pg.$eval("#grid .ticket .heart", (b) => b.disabled), true, "desligado: só consulta");
  assert.ok(await pg.$("#grid .ticket a.carteira"));
  assert.equal(await pg.$eval("#site-envio", (e) => e.hidden), true);

  await liga(pg);
  assert.equal(await pg.getAttribute("#site-marcar", "aria-pressed"), "true");
  assert.match(await texto(pg, "#toast-msg"), /ligado/);
  const card = pg.locator("#grid .ticket").first();
  const id = await card.getAttribute("data-id");
  assert.equal(await card.locator(".heart").isDisabled(), false);
  assert.equal(await pg.$("#grid .ticket a.carteira"), null, "sem o link para a carteira");
  const fav0 = await card.locator(".heart").getAttribute("aria-pressed");
  await card.locator(".heart").click();
  await espera(pg, 100);
  assert.notEqual(await card.locator(".heart").getAttribute("aria-pressed"), fav0);
  const m = await marcas(pg);
  assert.equal(m.ligado, true);
  assert.deepEqual(m.log.map((l) => l.id), [id]);
  assert.equal(m.log[0].antes.favorito, fav0 === "true");
  assert.equal(m.log[0].depois.favorito, fav0 !== "true");
  assert.deepEqual(Object.keys(m.vals[id]), ["F"]);
  assert.match(await texto(pg, "#site-envio"), /^1 cupom marcado neste aparelho ainda não foi para a carteira\. Enviar marcas$/);
  assert.equal((await pg.evaluate(() => window.__escritas)).length, 0, "nada vai ao banco");

  await pg.reload(); await pg.waitForSelector(".ticket"); await espera(pg, 300);
  assert.notEqual(await pg.locator(`#grid .ticket[data-id="${id}"] .heart`).getAttribute("aria-pressed"), fav0, "a marca volta por cima da cópia");
  assert.equal(await pg.$eval("#grid .ticket .heart", (b) => b.disabled), false, "continua ligado");

  // desfazer a marca (favoritar de novo), sem planilha: o cupom sai do que falta enviar
  await pg.locator(`#grid .ticket[data-id="${id}"] .heart`).click();
  await espera(pg, 100);
  assert.deepEqual((await marcas(pg)).log, []);
  assert.deepEqual((await marcas(pg)).vals, {});
  assert.equal(await pg.$eval("#site-envio", (e) => e.hidden), true);
  assert.deepEqual(pg.erros, []);
});

test("site: marcas guardadas com formato estragado são ignoradas, sem derrubar a página", async () => {
  const id = cupons()[0].id;
  const ruim = { ligado: true, dev: [], enviadoEm: ["x"], log: [5, null], fila: "x",
    vals: { a: [null], b: { F: null, U: { v: 1, em: "x" } }, [id]: { F: { v: { favorito: "sim" }, em: "2026-11-28T11:00:00.000Z" } } } };
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00",
    init: `try { if (!sessionStorage.getItem("__s")) { sessionStorage.setItem("__s", "1"); localStorage.setItem("cupons-em-dobro:site-marcas:v1", ${JSON.stringify(JSON.stringify(ruim))}); } } catch (_) {}` });
  assert.ok((await pg.$$eval("#grid .ticket", (t) => t.length)) > 0);
  assert.deepEqual(pg.erros, []);
  const s = await marcas(pg);
  assert.deepEqual(s.vals, {}, "nada estragado fica guardado");
  assert.equal(typeof s.dev, "string");
});

// nona rodada: o nome do arquivo e os avisos usavam a data UTC (no Brasil, depois das 21h, a de amanhã)
test("site: datas do envio no dia do aparelho, não no UTC (22:30 em Porto Alegre)", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T22:30:00-03:00", fuso: "America/Sao_Paulo" });
  await liga(pg);
  await pg.locator("#grid .ticket [data-act=\"use\"]").first().click();
  await espera(pg, 100);
  const baixou = pg.waitForEvent("download");
  await pg.click("#site-enviar");
  assert.equal((await baixou).suggestedFilename(), "marcas-do-site-2026-11-28.json");
  await espera(pg, 100);
  assert.match(await texto(pg, "#site-envio-txt"), /última exportação 28\/11/);
});

test("site: marcar como usado e Desfazer; Enviar marcas baixa o arquivo para o Claude", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00" });
  await liga(pg);
  const card = pg.locator("#grid .ticket").first();
  const id = await card.getAttribute("data-id");
  const nome = await card.locator(".tname").textContent();
  await card.locator('[data-act="use"]').click();
  await espera(pg, 100);
  assert.equal(await pg.$(`#grid .ticket[data-id="${id}"]`), null, "saiu dos disponíveis");
  await pg.click("#toast-undo");
  await espera(pg, 100);
  assert.deepEqual((await marcas(pg)).log, [], "Desfazer tira a marca");
  await pg.locator(`#grid .ticket[data-id="${id}"] [data-act="use"]`).click();
  await espera(pg, 100);

  const baixou = pg.waitForEvent("download");
  await pg.click("#site-enviar");
  const d = await baixou;
  assert.match(d.suggestedFilename(), /^marcas-do-site-2026-11-28\.json$/);
  const arq = JSON.parse(fs.readFileSync(await d.path(), "utf8"));
  assert.equal(arq.tipo, "cupons-em-dobro/marcas-do-site");
  assert.equal(arq.versao, 2);
  assert.equal(arq.copiaDe, "2026-11-28");
  assert.equal(arq.marcas.length, 1);
  assert.equal(arq.marcas[0].id, id);
  assert.equal(arq.marcas[0].nome, nome.replace(", já usado", ""));
  assert.deepEqual(arq.marcas[0].depois, { favorito: arq.marcas[0].antes.favorito, usado: true, usadoEm: "2026-11-28" });
  await espera(pg, 100);
  assert.match(await texto(pg, "#site-envio"), /\(última exportação 28\/11\/26/, "marca continua até a carteira ser atualizada");
  assert.match(await texto(pg, "#toast-msg"), /baixado/);
  assert.deepEqual(pg.erros, []);
});

test("site: a cópia nova (marcasEm) vale por cima do aparelho no campo em que for mais nova", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00" });
  await liga(pg);
  const [a, b] = await pg.$$eval("#grid .ticket", (t) => t.filter((x) => x.querySelector(".heart").getAttribute("aria-pressed") === "false").slice(0, 2).map((x) => x.dataset.id));
  await pg.locator(`#grid .ticket[data-id="${a}"] .heart`).click();
  await espera(pg, 50);
  await pg.locator(`#grid .ticket[data-id="${b}"] .heart`).click();
  await espera(pg, 50);
  const s = await marcas(pg);
  // a cópia nova já tem o favorito de a (com a mesma hora) e um de b mais velho que o do aparelho
  const marcasEm = { [a]: { F: s.vals[a].F.em }, [b]: { F: "2026-11-28T10:00:00.000Z" } };
  await pg.route("https://cupons.test/snapshot.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(snapshot({ sincronizadoAte: "2026-11-28T12:00:00.000Z", marcasEm })) }));
  await pg.reload(); await pg.waitForSelector(".ticket"); await espera(pg, 300);
  const s2 = await marcas(pg);
  assert.deepEqual(Object.keys(s2.vals), [b], "a: a cópia já tem; b: a marca do aparelho é mais nova e fica");
  assert.deepEqual(s2.log.map((l) => l.id), [b]);
  assert.equal(await pg.getAttribute(`#grid .ticket[data-id="${a}"] .heart`, "aria-pressed"), "false", "a: vale a cópia (que não tem o favorito)");
  assert.equal(await pg.getAttribute(`#grid .ticket[data-id="${b}"] .heart`, "aria-pressed"), "true", "b: vale o aparelho");
  assert.match(await texto(pg, "#site-envio"), /^1 cupom/);
  assert.deepEqual(pg.erros, []);
});

test("site: marcas guardadas na versão 73 continuam valendo", async () => {
  const c = cupons().find((x) => !x.favorito && !x.usado);
  const antigo = { ligado: true, enviadoEm: null, marcas: { [c.id]: { nome: c.nome, antes: { favorito: false, usado: false, usadoEm: null }, depois: { favorito: true, usado: false, usadoEm: null }, em: "2026-11-28T11:00:00.000Z" } } };
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00",
    init: `if (!sessionStorage.getItem("__v73")) { localStorage.setItem("cupons-em-dobro:site-marcas:v1", ${JSON.stringify(JSON.stringify(antigo))}); sessionStorage.setItem("__v73", "1"); }` });
  await pg.fill("#q", c.nome); await espera(pg, 250);
  assert.equal(await pg.getAttribute(`#grid .ticket[data-id="${c.id}"] .heart`, "aria-pressed"), "true");
  const s = await marcas(pg);
  assert.equal(s.log.length, 1);
  assert.equal(s.vals[c.id].F.em, "2026-11-28T11:00:00.000Z");
  assert.deepEqual(pg.erros, []);
});

test("artifact: sem a opção de marcar no aparelho (com banco e na cópia sem login)", async () => {
  const pg = await abrir();
  assert.equal(await pg.$eval("#site-marcar", (b) => b.hidden), true);
  await pg.context().close();
  const pg2 = await abrir({ semBanco: true, snapshot: snapshot() });
  assert.equal(await pg2.$eval("#site-marcar", (b) => b.hidden), true);
  assert.equal(await pg2.$eval("#grid .ticket .heart", (b) => b.disabled), true);
});

test("site: axe sem violações com a opção ligada, o aviso de marcas e o Filtros aberto", async () => {
  let axe = null;
  try { axe = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8"); } catch (_) { return; }
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00" });
  await liga(pg);
  await pg.locator("#grid .ticket .heart").first().click();
  await espera(pg, 100);
  const roda = async () => {
    // com o aviso na tela: desde a rodada 22 ele é um marco ("Aviso"), fora do main (funciona com o Filtros aberto)
    await pg.evaluate(() => scrollTo(0, 0));
    if (!(await pg.evaluate(() => !!window.axe))) await pg.addScriptTag({ content: axe });
    return pg.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }))
      .violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`));
  };
  assert.deepEqual(await roda(), []);
  await abrirFiltros(pg);
  assert.deepEqual(await roda(), []);
});

// rodadas 19 a 22 de estresse para o TalkBack (30/11/2026): o que entrou depois da versão 66
const falas = (pg) => pg.evaluate(() => {
  window.__falas = [];
  new MutationObserver((ms) => { for (const m of ms) { const n = m.target.nodeType === 1 ? m.target : m.target.parentElement;
    const r = n?.closest('[aria-live]:not([aria-live="off"]),[role="status"]:not([aria-live="off"])'); const t = r?.textContent.trim(); if (t) window.__falas.push(t); } })
    .observe(document.body, { childList: true, characterData: true, subtree: true });
});
test("TalkBack: ligar e desligar \"Marcar neste aparelho\" fala uma coisa só (o aviso do topo muda calado)", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00" });
  await espera(pg, 1200);
  await abrirFiltros(pg);
  for (const ligado of [true, false]) {
    await falas(pg);
    await pg.click("#site-marcar");
    await espera(pg, 900);
    const f = [...new Set(await pg.evaluate(() => window.__falas))];
    assert.equal(f.length, 1, JSON.stringify(f));
    assert.match(f[0], ligado ? /ligado/ : /desligado/);
  }
});

test("TalkBack: cupom em que o leitor está, marcado como usado em outro aparelho pela planilha, diz por que o foco mudou", async () => {
  const { carrega, ligar, URL } = require("./lib/appsscript");
  const as = carrega();
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00", antes: (p) => ligar(p, as),
    init: `if (!sessionStorage.getItem("__ok")) { localStorage.setItem("cupons-em-dobro:site-marcas:v1", ${JSON.stringify(JSON.stringify({ ligado: true, url: URL }))}); sessionStorage.setItem("__ok", "1"); }` });
  await espera(pg, 1500);
  const a = await pg.$eval("#grid .ticket:nth-child(3)", (t) => ({ id: t.dataset.id, nome: t.querySelector(".tname").textContent }));
  await pg.evaluate((id) => document.querySelector(`.ticket[data-id="${id}"] .tname`).focus(), a.id);
  await falas(pg);
  const N = { favorito: false, usado: false, usadoEm: null };
  as.post(JSON.stringify({ aparelho: "outro", marcas: [{ em: "2026-11-28T15:00:01.000Z", id: a.id, nome: a.nome, antes: N, depois: { ...N, usado: true, usadoEm: "2026-11-28" } }] }));
  await pg.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await espera(pg, 1500);
  assert.equal(await pg.$(`#grid .ticket[data-id="${a.id}"]`), null, "saiu dos disponíveis");
  assert.ok(await pg.evaluate(() => !!document.activeElement.closest(".ticket")), "foco no vizinho");
  assert.deepEqual([...new Set(await pg.evaluate(() => window.__falas))], [`${a.nome} foi marcado como usado em outro aparelho.`]);
});

test("TalkBack: aviso (toast) num marco com nome e endereço inválido da planilha marcado no campo", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00" });
  await liga(pg);
  assert.equal(await pg.getAttribute("#toast", "role"), "region");
  assert.equal(await pg.getAttribute("#toast", "aria-label"), "Aviso");
  await abrirFiltros(pg);
  await pg.fill("#site-url", "lixo"); await pg.click("#site-url-ok"); await espera(pg, 100);
  assert.equal(await pg.getAttribute("#site-url", "aria-invalid"), "true");
  await pg.fill("#site-url", ""); await pg.click("#site-url-ok"); await espera(pg, 100);
  assert.equal(await pg.getAttribute("#site-url", "aria-invalid"), "false");
});

// puxar para atualizar: o site instalado na tela inicial não tem o recarregar do navegador
async function puxa(pg, de, ate, x = 200) {
  const cdp = await pg.context().newCDPSession(pg);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: de }] });
  for (let y = de; y <= ate; y += 20) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] }); await pg.waitForTimeout(16); }
  const texto = await pg.evaluate(() => document.querySelector(".puxar:not([hidden])")?.textContent || "");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  return texto;
}
test("app (tela inicial): puxar a lista para baixo no topo recarrega; pouco, de lado ou rolado não", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00", app: true });
  let recargas = 0; pg.on("framenavigated", (f) => { if (f === pg.mainFrame()) recargas++; });
  assert.equal(await puxa(pg, 300, 360), "Puxe para atualizar", "puxada curta: só avisa");
  await pg.waitForTimeout(500); assert.equal(recargas, 0, "puxada curta não recarrega");
  assert.equal(await pg.evaluate(() => document.querySelector(".puxar").hidden), true, "o indicador some ao soltar");
  await pg.evaluate(() => scrollTo(0, 400)); await pg.waitForTimeout(100);
  await puxa(pg, 300, 520); await pg.waitForTimeout(500);
  assert.equal(recargas, 0, "com a página rolada, é rolagem normal");
  await pg.evaluate(() => scrollTo(0, 0)); await pg.waitForTimeout(100);
  assert.equal(await puxa(pg, 300, 520), "Solte para atualizar");
  await pg.waitForLoadState("load"); await pg.waitForTimeout(500);
  assert.equal(recargas, 1, "recarregou");
  assert.deepEqual(pg.erros, []);
});
test("app (tela inicial): botão Atualizar no aviso da cópia (o TalkBack não faz o gesto); fora do app, nem gesto nem botão", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00", app: true });
  const b = pg.locator("#notice #app-atualizar");
  assert.equal(await b.count(), 1);
  const ax = await pg.evaluate(() => document.querySelector(".puxar")?.getAttribute("aria-hidden"));
  assert.equal(ax, "true", "o indicador do gesto é só visual");
  const nav = pg.waitForEvent("framenavigated");
  await b.click(); await nav;
  await pg.context().close();
  const web = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00" });
  assert.equal(await web.locator("#app-atualizar").count(), 0, "no navegador, o recarregar dele basta");
  assert.equal(await web.locator(".puxar").count(), 0);
});
// décima segunda rodada: no alto da página ficam os programas, os atalhos e a busca, e a puxada que começava neles não valia
test("app: puxar começando nos programas ou na busca (sem cursor) recarrega; com o cursor na busca, não", async () => {
  const pg = await abrir({ site: true, semBanco: true, snapshot: snapshot(), data: "2026-11-28T12:00:00", app: true });
  let recargas = 0; pg.on("load", () => recargas++);
  const centro = async (sel) => { const b = await pg.locator(sel).first().boundingBox(); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]; };
  for (const sel of [".prog-pill", "#q"]) {
    await pg.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); }); await pg.waitForTimeout(150);
    const [x, y] = await centro(sel);
    const antes = recargas;
    assert.equal(await puxa(pg, y, y + 200, x), "Solte para atualizar", sel);
    await pg.waitForLoadState("load"); await pg.waitForSelector(".ticket"); await pg.waitForTimeout(300);
    assert.equal(recargas, antes + 1, `recarrega começando em ${sel}`);
  }
  await pg.focus("#q"); await pg.evaluate(() => scrollTo(0, 0)); await pg.waitForTimeout(100);
  const [x, y] = await centro("#q");
  await puxa(pg, y, y + 200, x); await pg.waitForTimeout(500);
  assert.equal(recargas, 2, "com o cursor na busca, arrastar é do texto");
});
