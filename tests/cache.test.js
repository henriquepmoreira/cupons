// Primeira tela instantânea: a última lista do banco fica guardada no navegador e aparece na hora.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { abrir, fechar, cupons, texto, espera } = require("./lib/pagina");

after(fechar);

const CHAVE = "cupons-em-dobro:cache:v1";
const guardada = (ajuste) => { const cs = cupons(); if (ajuste) ajuste(cs); return { em: "2026-11-17T21:05:00.000Z", cupons: cs }; };
const lerCache = (pg) => pg.evaluate((k) => JSON.parse(localStorage.getItem(k) || "null"), CHAVE);

test("guarda a lista que veio do banco", async () => {
  const pg = await abrir();
  await pg.waitForTimeout(1700);
  const c = await lerCache(pg);
  assert.ok(c, "lista guardada");
  assert.equal(c.cupons.length, cupons().length);
  assert.match(c.em, /^\d{4}-\d\d-\d\dT/);
});

test("com banco lento, mostra a lista guardada na hora e troca pela do banco quando ele chega", async () => {
  // na guardada, o primeiro cupom não é favorito; no banco é
  const docs0 = cupons();
  const id = docs0[0].id, favBanco = !docs0[0].favorito;
  const pg = await abrir({
    atrasoBanco: 2500, esperarCartoes: false,
    cache: guardada((cs) => { cs[0].favorito = !favBanco; }),
    ajustar: (docs) => { docs[0].favorito = favBanco; },
  });
  await pg.waitForSelector(".ticket", { timeout: 1000 });
  const coracao = `.ticket[data-id="${id}"] .heart`;
  assert.equal(await pg.$eval(coracao, (b) => b.getAttribute("aria-pressed")), String(!favBanco), "valor da guardada");
  await pg.waitForTimeout(1700);
  assert.match(await texto(pg, "#notice"), /^Lista guardada neste aparelho \(17\/11\/26 \d\d:\d\d17 de novembro de 2026, às \d\d:\d\d\)\. Atualizando…$/);
  await pg.waitForTimeout(1200);
  assert.equal(await pg.$eval(coracao, (b) => b.getAttribute("aria-pressed")), String(favBanco), "o banco vale");
  assert.equal(await pg.$eval("#notice", (e) => e.hidden), true, "aviso some");
  assert.deepEqual(pg.erros, []);
});

test("banco rápido: o aviso da lista guardada nem aparece", async () => {
  const pg = await abrir({ cache: guardada(), atrasoBanco: 300 });
  await pg.waitForTimeout(1800);
  assert.equal(await pg.$eval("#notice", (e) => e.hidden), true);
});

test("favoritar antes de o banco responder: a marca vai ao banco quando ele chega", async () => {
  const pg = await abrir({ cache: guardada(), atrasoBanco: 2000, esperarCartoes: false });
  await pg.waitForSelector(".ticket", { timeout: 1000 });
  const id = await pg.$eval("#grid .ticket", (t) => t.dataset.id);
  const antes = await pg.$eval("#grid .ticket .heart", (b) => b.getAttribute("aria-pressed"));
  await pg.click("#grid .ticket .heart");
  await espera(pg);
  assert.notEqual(await pg.$eval(`.ticket[data-id="${id}"] .heart`, (b) => b.getAttribute("aria-pressed")), antes, "resposta na hora");
  assert.deepEqual(await pg.evaluate(() => window.__escritas), []);
  await pg.waitForTimeout(2300);
  const esc = await pg.evaluate(() => window.__escritas);
  assert.equal(esc.length, 1);
  assert.equal(esc[0].id, id);
  assert.equal(String(esc[0].patch.favorito), antes === "true" ? "false" : "true");
  assert.equal(await pg.$eval(`.ticket[data-id="${id}"] .heart`, (b) => b.getAttribute("aria-pressed")), String(esc[0].patch.favorito));
});

test("sem banco e sem cópia publicada: a lista guardada fica, só para consulta", async () => {
  const pg = await abrir({ cache: guardada(), semBanco: true });
  await pg.waitForTimeout(300);
  assert.ok((await pg.$$eval("#grid .ticket", (t) => t.length)) > 0);
  assert.match(await texto(pg, "#notice"), /^Cópia da carteira de 17\/11\/2617 de novembro de 2026, só para consulta/);
  assert.equal(await pg.$$eval("#grid .ticket .heart:not([disabled])", (b) => b.length), 0, "sem favoritar");
});

test("lista guardada estragada é ignorada", async () => {
  const pg = await abrir({ cache: { em: 1, cupons: "x" } });
  assert.ok((await pg.$$eval("#grid .ticket", (t) => t.length)) > 0);
  assert.deepEqual(pg.erros, []);
});

// nona rodada de estresse: uma entrada estragada na lista guardada fazia o primeiro desenho falhar, e a página
// ficava em "Carregando" para sempre (o erro interrompia a ida ao banco)
test("lista guardada com entradas estragadas: usa as boas ou espera o banco, sem travar", async () => {
  for (const cs of [["x"], [null], [{ id: 5, programa: "poa-em-dobro", nome: "X" }], [null, ...cupons().slice(0, 3)]]) {
    const pg = await abrir({ cache: { em: "2026-11-17T21:05:00.000Z", cupons: cs }, atrasoBanco: 800 });
    await pg.waitForTimeout(1200);
    assert.equal(await pg.$$eval("#grid .ticket", (t) => t.length), 40, JSON.stringify(cs).slice(0, 40));
    assert.deepEqual(pg.erros, []);
    await pg.context().close();
  }
});

test("aviso da lista guardada com o dia e a hora do aparelho (lista das 22:00 em Porto Alegre)", async () => {
  const pg = await abrir({ cache: { ...guardada(), em: "2026-11-30T01:00:00.000Z" }, atrasoBanco: 4000, fuso: "America/Sao_Paulo", data: "2026-11-29T23:00:00-03:00" });
  await pg.waitForTimeout(1800);
  assert.match(await texto(pg, "#notice"), /29\/11\/26 22:00/);
});

test("preferências estragadas valem como vazias (ordem, listas, filtros)", async () => {
  const pg = await abrir({ prefs: { lista: "completa", sort: "__proto__", cidades: "Canoas", categorias: [{}], bairros: 5, regras: { a: 1 }, ganhe: "x", pertoGps: [-30, -51, 9], fav: "não" } });
  assert.equal(await pg.$$eval("#grid .ticket", (t) => t.length), 40);
  assert.match(await texto(pg, "#result-count"), /^\d+ cupons disponíveis/);
  assert.deepEqual(pg.erros, []);
});

// lista guardada e cópia publicada enxutas: sem regras e sem valores vazios
test("a lista guardada vai enxuta: sem regras nem vazios, com feriados false mantido", async () => {
  const pg = await abrir();
  await pg.waitForTimeout(1700);
  const c = await lerCache(pg);
  const todos = c.cupons;
  assert.ok(todos.every((x) => !("regras" in x)), "sem regras");
  assert.ok(todos.every((x) => Object.values(x).every((v) => v !== null && !(Array.isArray(v) && !v.length))), "sem null nem listas vazias");
  assert.ok(todos.every((x) => x.favorito !== false && x.usado !== false), "favorito/usado false não são guardados");
  assert.ok(todos.some((x) => x.feriados === false), "feriados: false continua (quer dizer que não vale)");
  const bruto = JSON.stringify(cupons()).length, guardado = JSON.stringify(todos).length;
  assert.ok(guardado < bruto * 0.8, `${Math.round(guardado / 1024)} KB x ${Math.round(bruto / 1024)} KB`);
});

// cópia publicada como scripts/gerar-snapshot.py gera
function copiaPublicada() {
  const FALSO = new Set(["favorito", "usado", "maisUnidades", "verRegras"]);
  const cs = cupons();
  const regras = Object.fromEntries(cs.filter((c) => c.regras).map((c) => [c.id, c.regras]));
  const enx = cs.map((c) => Object.fromEntries(Object.entries(c).filter(([k, v]) => k !== "regras" && v != null && !(Array.isArray(v) && !v.length) && !(v === false && FALSO.has(k)))));
  return { snapshot: { geradoEm: "2026-11-18", regras: "regras.json", cupons: enx }, regras, cs };
}

test("sem login: a cópia publicada vem sem regras e elas chegam depois (painel e busca)", async () => {
  const { snapshot, regras, cs } = copiaPublicada();
  // palavra que só aparece nas regras de algum cupom
  const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const fora = norm(cs.map((c) => JSON.stringify({ ...c, regras: "" })).join(" "));
  let palavra = null, dono = null;
  for (const c of cs.filter((x) => x.regras && !x.usado)) {
    palavra = norm(c.regras).split(/[^a-z]+/).find((w) => w.length >= 8 && !fora.includes(w));
    if (palavra) { dono = c; break; }
  }
  assert.ok(palavra, "achou uma palavra só das regras");
  const pg = await abrir({ semBanco: true, snapshot, regras });
  await pg.waitForFunction((id) => document.querySelector(`.ticket[data-id="${id}"]`) || true, dono.id);
  await pg.fill("#q", palavra);
  await pg.waitForFunction((id) => !!document.querySelector(`#grid .ticket[data-id="${CSS.escape(id)}"]`), dono.id, { timeout: 4000 });
  await pg.click(`#grid .ticket[data-id="${dono.id}"] .det:not(.outros) summary`);
  await pg.waitForTimeout(100);
  const txt = await pg.$eval(`#grid .ticket[data-id="${dono.id}"] .det-body`, (e) => e.textContent);
  assert.ok(txt.includes("Regras do estabelecimento"), "o painel mostra as regras");
});

test("favoritar regrava só as marcas; ao reabrir com o banco lento, a marca vem delas", async () => {
  const pg = await abrir();
  await pg.waitForTimeout(1800);
  const bruta = () => pg.evaluate(() => localStorage.getItem("cupons-em-dobro:cache:v1"));
  const antes = await bruta();
  assert.ok(antes && JSON.parse(antes).h, "lista guardada com hash dos dados");
  const { id, fav } = await pg.evaluate(() => {
    const t = document.querySelector("#grid .ticket"); const b = t.querySelector(".heart");
    b.click(); return { id: t.dataset.id, fav: document.querySelector(`.ticket[data-id="${t.dataset.id}"] .heart`).getAttribute("aria-pressed") === "true" };
  });
  // o banco confirma a gravação com um snapshot (o falso não faz isso sozinho); antes o teste lia o botão já
  // descartado e comparava valores antigos dos dois lados
  await pg.evaluate(() => window.__snap());
  await pg.waitForTimeout(1800);
  assert.equal(await bruta(), antes, "a lista inteira não foi regravada");
  const m = await pg.evaluate(() => JSON.parse(localStorage.getItem("cupons-em-dobro:marcas:v1")));
  assert.equal(!!m.marcas[id]?.f, fav, "a marca nova está nas marcas");
  // reabre com o banco demorando: a primeira tela é a lista guardada + marcas
  await pg.addInitScript("window.__atrasoBanco = 4000");
  await pg.reload();
  await pg.waitForSelector(".ticket", { timeout: 1500 });
  const agora = await pg.$eval(`.ticket[data-id="${id}"] .heart`, (b) => b.getAttribute("aria-pressed") === "true");
  assert.equal(agora, fav, "a marca aparece antes de o banco responder");
  assert.match(await pg.$eval("#result-count", (e) => e.textContent), /cupons/);
});

// décima rodada de estresse: um campo com tipo errado num cupom derrubava o desenho da página inteira
test("cupons com campos de tipo errado (banco ou cópia) não derrubam a página nem injetam HTML", async () => {
  const estraga = (docs) => {
    const [a, b, c, d, e, f, g] = docs;
    Object.assign(a, { nome: 5, horarios: { seg: ["11:00 - 14:00"] }, comodidades: "Pet Friendly", ordem: "3" });
    Object.assign(b, { outrasUnidades: { a: 1 }, unidade: [1], categoriasApp: ["To Go", 5], feriados: "não" });
    Object.assign(c, { nome: " ", item: '<img src=x onerror="window.__xss=1">', usadoEm: 7, favorito: [1] });
    Object.assign(d, { comodidades: ["constructor", "toString"], regras: { a: 1 } });
    Object.assign(e, { programa: "desconhecido" });
    Object.assign(f, { unidade: null, horarios: 7, outrasUnidades: [null, { cidade: 5 }] });
    Object.assign(g, { emF: 7, marcaEm: "x", nome: "Nome com ‮ e 😀".repeat(20) });
    return docs;
  };
  for (const site of [false, true]) {
    const docs = estraga(cupons());
    const pg = await abrir({ ajustar: () => docs, ...(site ? { site: true, semBanco: true, snapshot: { geradoEm: "2026-11-29", cupons: docs } } : {}), largura: 320, compacta: true });
    await pg.click("#filters-toggle"); await pg.click("#aba-oque"); await pg.waitForTimeout(100); await pg.click("#filters-close");
    await pg.selectOption("#sort", "az").catch(() => {});
    await pg.evaluate(() => { for (const x of document.querySelectorAll("#grid details")) x.open = true; });
    await pg.waitForTimeout(200);
    assert.ok((await pg.$$eval("#grid .ticket", (t) => t.length)) > 0, "lista na tela");
    assert.deepEqual(pg.erros, [], site ? "site" : "carteira");
    assert.equal(await pg.evaluate(() => !!window.__xss || !!document.querySelector("#grid img[src=x]")), false, "sem HTML injetado");
    assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "sem rolagem lateral em 320 px");
    assert.equal(await pg.$(`#grid .ticket[data-id="${docs[4].id}"]`), null, "programa desconhecido não aparece");
    await pg.context().close();
  }
});

// décima primeira rodada: com a cópia estragada, a página ficava sem lista e ignorava o aviso de cópia nova do service worker
test("site sem lista (cópia estragada) se recupera com o aviso de cópia nova", async () => {
  const pg = await abrir({ site: true, semBanco: true, esperarCartoes: false, antes: (p) => p.route("https://cupons.test/snapshot.json", (r) => r.fulfill({ contentType: "text/html", body: "<html>portal</html>" })) });
  await pg.waitForTimeout(1500);
  assert.equal(await pg.$$eval("#grid .ticket", (t) => t.length), 0, "sem lista com a cópia estragada");
  await pg.unroute("https://cupons.test/snapshot.json");
  await pg.route("https://cupons.test/snapshot.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ geradoEm: "2026-11-29", cupons: cupons() }) }));
  await pg.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { tipo: "snapshot" } })));
  await pg.waitForSelector("#grid .ticket", { timeout: 5000 });
  assert.deepEqual(pg.erros, []);
});
